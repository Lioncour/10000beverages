"""Who do I drink with? Face recognition for 10000beverages, run on your own PC.

    python tools/faces.py scan      fetch new images from Drive, find the faces in them
    python tools/faces.py review    open a local page to name the people
    python tools/faces.py export    write public/people.json and the face pictures for the site
    python tools/faces.py status    counts

Everything it learns (face crops, face prints, your names) stays in .faces/, which
git ignores. Only `export` writes something the site publishes, and only for people
you named and didn't hide.

Models: OpenCV's YuNet (detection) and SFace (recognition), fetched once from
github.com/opencv/opencv_zoo into .faces/models/.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")
import cv2  # noqa: E402
import numpy as np
from scipy.cluster.hierarchy import fcluster, linkage

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / ".faces"
CROPS = DATA / "crops"
MODELS = DATA / "models"
FACES = DATA / "faces.json"
EMB = DATA / "emb.npy"
LABELS = DATA / "labels.json"
PUBLIC = ROOT / "public"
REVIEW_PAGE = Path(__file__).with_name("faces_review.html")

ZOO = "https://github.com/opencv/opencv_zoo/raw/main/models/"
MODEL_URLS = {
    "face_detection_yunet_2023mar.onnx": ZOO + "face_detection_yunet/face_detection_yunet_2023mar.onnx",
    "face_recognition_sface_2021dec.onnx": ZOO + "face_recognition_sface/face_recognition_sface_2021dec.onnx",
}

IMAGE_SIZE = 1600      # longest side of the image we fetch from Drive
MIN_SCORE = 0.8        # detector confidence
MIN_FACE = 40          # px, shorter side of the face box in the fetched image
CROP_SIZE = 160
T_AUTO = 0.45          # cosine similarity to put a new face with a named person
T_GROUP = 0.40         # average similarity inside a group of unnamed faces
TOP_K = 3              # a face is compared with a person's K most similar named faces
T_MAYBE = 0.36        # below T_AUTO: only a suggestion you answer yes or no to
MARGIN = 0.06         # ... and this much more like that person than like anyone else
SAME = 0.5            # two named people this alike are asked about: one person?
SMALL = 60            # px: a single face smaller than this is rarely worth naming
HINT = 0.5             # centre-to-centre similarity to ask "is this X?"
IGNORE = "__ignore__"
PORT = 8765


# ---------------------------------------------------------------- files

def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def write_json(path: Path, value, indent=None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=indent), encoding="utf-8")
    tmp.replace(path)


def read_env() -> dict[str, str]:
    env = {}
    for name in (".env", ".env.local"):
        try:
            lines = (ROOT / name).read_text(encoding="utf-8").splitlines()
        except FileNotFoundError:
            continue
        for line in lines:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                env[key.strip()] = value.strip().strip("\"'")
    return env


def load_db():
    db = read_json(FACES, {"images": {}, "faces": []})
    emb = np.load(EMB) if EMB.exists() else np.zeros((0, 128), np.float32)
    if len(emb) != len(db["faces"]):
        sys.exit(f"{FACES.name} and {EMB.name} disagree; delete .faces/ and scan again")
    return db, emb


def save_db(db, emb) -> None:
    DATA.mkdir(exist_ok=True)
    tmp = EMB.with_suffix(".tmp.npy")
    np.save(tmp, emb)
    tmp.replace(EMB)
    write_json(FACES, db)


def load_labels():
    labels = read_json(LABELS, {})
    labels.setdefault("faces", {})    # face id -> name, or IGNORE
    labels.setdefault("not", {})      # face id -> names it is not
    labels.setdefault("people", {})   # name -> {"me": bool, "hidden": bool}
    labels.setdefault("distinct", []) # [name, name]: looked at, two different people
    labels.setdefault("sure", [])     # face ids looked at and confirmed as named
    return labels


# ---------------------------------------------------------------- Drive

def http_get(url: str, tries: int = 3) -> bytes:
    for attempt in range(tries):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "faces-script"})
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code < 500 and error.code != 429:
                raise
            last = error
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            last = error
        time.sleep(2 * (attempt + 1))
    raise last


def list_images(env) -> list[dict]:
    key, folder = env.get("VITE_GOOGLE_API_KEY"), env.get("VITE_GOOGLE_DRIVE_FOLDER_ID")
    if not key or not folder:
        sys.exit("VITE_GOOGLE_API_KEY and VITE_GOOGLE_DRIVE_FOLDER_ID must be set in .env")
    files, token = [], None
    while True:
        query = {
            "q": f"'{folder}' in parents and mimeType contains 'image/' and trashed = false",
            "fields": "nextPageToken,files(id,name,thumbnailLink)",
            "pageSize": "1000",
            "key": key,
        }
        if token:
            query["pageToken"] = token
        try:
            page = json.loads(http_get("https://www.googleapis.com/drive/v3/files?" + urllib.parse.urlencode(query)))
        except urllib.error.HTTPError as error:
            try:
                reason = json.loads(error.read())["error"]["message"]
            except Exception:
                reason = error.reason
            sys.exit(f"Drive refused the listing ({error.code}): {reason}")
        files += page.get("files", [])
        token = page.get("nextPageToken")
        if not token:
            return files


def fetch_image(file: dict):
    urls = [f"https://drive.google.com/thumbnail?id={file['id']}&sz=w{IMAGE_SIZE}"]
    if file.get("thumbnailLink"):
        urls.insert(0, re.sub(r"=s\d+$", f"=s{IMAGE_SIZE}", file["thumbnailLink"]))
    for url in urls:
        try:
            image = cv2.imdecode(np.frombuffer(http_get(url), np.uint8), cv2.IMREAD_COLOR)
        except Exception:
            image = None
        if image is not None:
            return image
    return None


# ---------------------------------------------------------------- faces

def models():
    MODELS.mkdir(parents=True, exist_ok=True)
    for name, url in MODEL_URLS.items():
        path = MODELS / name
        if not path.exists():
            print(f"fetching model {name} ...")
            data = http_get(url)
            if len(data) < 100_000:
                sys.exit(f"{name}: the download is not a model ({len(data)} bytes)")
            path.write_bytes(data)
    detector = cv2.FaceDetectorYN.create(str(MODELS / "face_detection_yunet_2023mar.onnx"), "", (320, 320), MIN_SCORE, 0.3, 5000)
    recogniser = cv2.FaceRecognizerSF.create(str(MODELS / "face_recognition_sface_2021dec.onnx"), "")
    return detector, recogniser


def crop_face(image, x, y, w, h):
    """A square around the face with some air, for showing to a human."""
    side = max(w, h) * 1.5
    cx, cy = x + w / 2, y + h / 2
    height, width = image.shape[:2]
    x1, y1 = int(max(0, cx - side / 2)), int(max(0, cy - side / 2))
    x2, y2 = int(min(width, cx + side / 2)), int(min(height, cy + side / 2))
    return cv2.resize(image[y1:y2, x1:x2], (CROP_SIZE, CROP_SIZE), interpolation=cv2.INTER_AREA)


def find_faces(image, detector, recogniser):
    height, width = image.shape[:2]
    detector.setInputSize((width, height))
    _, found = detector.detect(image)
    result = []
    for row in found if found is not None else []:
        x, y, w, h = (float(v) for v in row[:4])
        if min(w, h) < MIN_FACE:
            continue
        feature = recogniser.feature(recogniser.alignCrop(image, row))[0]
        box = [max(0.0, x / width), max(0.0, y / height), min(1.0, (x + w) / width), min(1.0, (y + h) / height)]
        result.append(({"box": [round(v, 4) for v in box], "score": round(float(row[14]), 3), "px": int(min(w, h))},
                       feature.astype(np.float32), crop_face(image, x, y, w, h)))
    return result


def scan(args) -> None:
    files = list_images(read_env())
    print(f"{len(files)} images in the Drive folder")
    db, emb = load_db()
    if args.redo:
        db, emb = {"images": {}, "faces": []}, np.zeros((0, 128), np.float32)
        shutil.rmtree(CROPS, ignore_errors=True)
    todo = [f for f in files if f["id"] not in db["images"]]
    if args.limit:
        todo = todo[: args.limit]
    if not todo:
        print("nothing new")
        return
    detector, recogniser = models()
    CROPS.mkdir(parents=True, exist_ok=True)
    rows, failed, started = [emb], 0, time.time()
    with ThreadPoolExecutor(8) as pool:
        for n, (file, image) in enumerate(zip(todo, pool.map(fetch_image, todo)), 1):
            if image is None:
                failed += 1
            else:
                faces = find_faces(image, detector, recogniser)
                for i, (face, feature, crop) in enumerate(faces):
                    face.update(id=f"{file['id']}_{i}", image=file["id"])
                    cv2.imwrite(str(CROPS / f"{face['id']}.jpg"), crop, [cv2.IMWRITE_JPEG_QUALITY, 88])
                    db["faces"].append(face)
                    rows.append(feature[None])
                db["images"][file["id"]] = {"name": file["name"], "faces": len(faces)}
            if n % 50 == 0 or n == len(todo):
                emb = np.concatenate(rows)
                rows = [emb]
                save_db(db, emb)
                print(f"  {n}/{len(todo)} images, {len(db['faces'])} faces so far ({time.time() - started:.0f} s)")
    if failed:
        print(f"{failed} images could not be fetched; run scan again to retry them")
    print("next: python tools/faces.py review")


# ---------------------------------------------------------------- who is who

def arrange(db, emb, labels):
    """Sort every face: people (named by you, plus new faces that look like them) and
    groups of unnamed faces that look alike. Returns (people, groups, ignored, maybe):
    people is name -> [(face index, automatic)], groups is a list of index lists, and
    maybe lists (face index, name, index of that person's most similar named face,
    score) for faces that resemble someone but not surely enough to be counted."""
    faces = db["faces"]
    unit = emb / np.maximum(np.linalg.norm(emb, axis=1, keepdims=True), 1e-9)
    named = labels["faces"]
    people: dict[str, list] = {}
    free, ignored = [], 0
    for i, face in enumerate(faces):
        name = named.get(face["id"])
        if name == IGNORE:
            ignored += 1
        elif name:
            people.setdefault(name, []).append((i, False))
        else:
            free.append(i)

    rest, maybe = free, []
    if people and free:
        names = list(people)
        scores = np.empty((len(free), len(names)), np.float32)
        for column, name in enumerate(names):
            similar = unit[free] @ unit[[i for i, _ in people[name]]].T
            k = min(TOP_K, similar.shape[1])
            scores[:, column] = np.sort(similar, axis=1)[:, -k:].mean(axis=1)
        # Nobody is in one picture twice: a face is not X when X is already named there.
        pictures = [{faces[i]["image"] for i, _ in people[name]} for name in names]
        for row, i in enumerate(free):
            for name in labels["not"].get(faces[i]["id"], []):
                if name in names:
                    scores[row, names.index(name)] = -1
            for column, named_in in enumerate(pictures):
                if faces[i]["image"] in named_in:
                    scores[row, column] = -1
        best = scores.argmax(axis=1)
        ranked = np.sort(scores, axis=1)
        named_faces = {name: [i for i, _ in members] for name, members in people.items()}
        rest = []
        for row, i in enumerate(free):
            name, score = names[best[row]], float(scores[row, best[row]])
            if score >= T_AUTO:
                people[name].append((i, True))
                continue
            rest.append(i)
            margin = score - float(ranked[row, -2]) if len(names) > 1 else score
            if score >= T_MAYBE and margin >= MARGIN:
                theirs = named_faces[name]
                maybe.append((i, name, theirs[int(np.argmax(unit[i] @ unit[theirs].T))], score))
        maybe.sort(key=lambda m: -m[3])

    if len(rest) > 1:
        cluster = fcluster(linkage(unit[rest], "average", "cosine"), 1 - T_GROUP, "distance")
        by_cluster: dict[int, list] = {}
        for i, c in zip(rest, cluster):
            by_cluster.setdefault(int(c), []).append(i)
        groups = list(by_cluster.values())
    else:
        groups = [[i] for i in rest]
    quality = lambda i: -faces[i]["score"] * faces[i]["px"]
    for group in groups:
        group.sort(key=quality)
    groups.sort(key=lambda g: (-len({faces[i]["image"] for i in g}), faces[g[0]]["id"]))
    return people, groups, ignored, maybe


def drinks(faces, members) -> int:
    return len({faces[i]["image"] for i, _ in members})


def state(db, emb, labels) -> dict:
    faces = db["faces"]
    people, groups, ignored, maybe = arrange(db, emb, labels)
    for name in labels["people"]:
        people.setdefault(name, [])
    rows = []
    for name, members in people.items():
        info = labels["people"].get(name, {})
        members.sort(key=lambda m: (not m[1], -faces[m[0]]["score"] * faces[m[0]]["px"]))
        rows.append({"name": name, "me": bool(info.get("me")), "hidden": bool(info.get("hidden")),
                     "count": drinks(faces, members),
                     "faces": [{"id": faces[i]["id"], "auto": auto} for i, auto in members]})
    rows.sort(key=lambda r: (-r["count"], r["name"].lower()))

    # A group that is probably someone you already named (the same person often
    # ends up in two groups: with and without cap, glasses or beard).
    unit = emb / np.maximum(np.linalg.norm(emb, axis=1, keepdims=True), 1e-9)
    centre = lambda indices: unit[indices].mean(axis=0) / max(np.linalg.norm(unit[indices].mean(axis=0)), 1e-9)
    known = [(name, centre([i for i, auto in members if not auto]))
             for name, members in people.items() if any(not auto for _, auto in members)]

    def hint(group):
        if not known:
            return None
        here = centre(group)
        name, score = max(((name, float(here @ c)) for name, c in known), key=lambda pair: pair[1])
        wrong = {n for i in group for n in labels["not"].get(faces[i]["id"], [])}
        return name if score >= HINT and name not in wrong else None

    return {"people": rows,
            "checks": checks(faces, unit, people, labels),
            "small": [faces[g[0]]["id"] for g in groups if len(g) == 1 and faces[g[0]]["px"] < SMALL],
            "groups": [{"faces": [faces[i]["id"] for i in g], "hint": hint(g)} for g in groups],
            "suggestions": [{"face": faces[i]["id"], "name": name, "like": faces[j]["id"]} for i, name, j, _ in maybe],
            "images": len(db["images"]), "faces": len(faces), "ignored": ignored}


def checks(faces, unit, people, labels) -> dict:
    """Things in the naming that look wrong, for a human to settle."""
    named = {name: [i for i, auto in members if not auto] for name, members in people.items()}
    named = {name: members for name, members in named.items() if members}
    names = list(named)
    show = lambda indices: [faces[i]["id"] for i in sorted(indices, key=lambda i: -faces[i]["score"] * faces[i]["px"])]

    # Two names for one person?
    same = []
    if len(names) > 1:
        centres = np.stack([unit[named[n]].mean(axis=0) for n in names])
        centres /= np.maximum(np.linalg.norm(centres, axis=1, keepdims=True), 1e-9)
        alike = centres @ centres.T
        settled = {frozenset(pair) for pair in labels["distinct"]}
        for a in range(len(names)):
            for b in range(a + 1, len(names)):
                if alike[a, b] >= SAME and frozenset((names[a], names[b])) not in settled:
                    same.append((float(alike[a, b]), names[a], names[b]))
        same.sort(reverse=True)

    # One person twice in a picture: one of the faces is somebody else.
    twice = []
    for name, members in named.items():
        by_picture: dict[str, list] = {}
        for i in members:
            by_picture.setdefault(faces[i]["image"], []).append(i)
        twice += [{"name": name, "faces": show(group)} for group in by_picture.values() if len(group) > 1]

    # A named face that looks more like someone else, or little like its own person.
    doubtful = []
    sure = set(labels["sure"])
    everyone = [i for members in named.values() for i in members]
    if len(names) > 1 and everyone:
        owner = [name for name, members in named.items() for _ in members]
        score = np.empty((len(everyone), len(names)), np.float32)
        nearest = np.empty((len(everyone), len(names)), np.int64)
        for column, name in enumerate(names):
            similar = unit[everyone] @ unit[named[name]].T
            ranked = np.sort(similar, axis=1)
            k = min(TOP_K, similar.shape[1])
            score[:, column] = ranked[:, -k:].mean(axis=1)
            # Against its own person a face is not compared with itself.
            own = [row for row, who in enumerate(owner) if who == name]
            if len(own) > 1:
                rest = similar[own].copy()
                rest[np.arange(len(own)), np.arange(len(own))] = -1
                k = min(TOP_K, len(own) - 1)
                score[own, column] = np.sort(rest, axis=1)[:, -k:].mean(axis=1)
                similar[own] = rest
            nearest[:, column] = similar.argmax(axis=1)
        for row, i in enumerate(everyone):
            mine = names.index(owner[row])
            if len(named[owner[row]]) < 3 or faces[i]["id"] in sure:
                continue
            others = score[row].copy()
            others[mine] = -1
            other = int(others.argmax())
            if score[row, mine] < 0.30 or others[other] > score[row, mine] + 0.05:
                doubtful.append({"face": faces[i]["id"], "name": owner[row],
                                 "like": faces[named[owner[row]][nearest[row, mine]]]["id"],
                                 "other": names[other],
                                 "otherLike": faces[named[names[other]][nearest[row, other]]]["id"],
                                 "gap": float(others[other] - score[row, mine])})
        doubtful.sort(key=lambda d: -d["gap"])

    return {"same": [{"a": a, "b": b, "facesA": show(named[a])[:4], "facesB": show(named[b])[:4]} for _, a, b in same[:20]],
            "twice": twice, "doubtful": doubtful[:40]}


def apply(labels, action: dict) -> None:
    """One change from the review page."""
    kind = action.get("action")
    ids = [str(f) for f in action.get("faces", [])]
    name = " ".join(str(action.get("name", "")).split())[:60]
    if name == IGNORE:
        raise ValueError("that name is taken")
    # "tore" and "TORE" are the person already called "Tore": one spelling per name.
    known = {existing.casefold(): existing for existing in labels["people"]}
    spelled = lambda text: known.get(text.casefold(), text)
    if kind in ("name", "reject"):
        name = spelled(name)
    if kind == "name":
        if not name or not ids:
            raise ValueError("a name and faces are needed")
        labels["people"].setdefault(name, {})
        for fid in ids:
            labels["faces"][fid] = name
            if name in labels["not"].get(fid, []):
                labels["not"][fid].remove(name)
    elif kind == "ignore":
        for fid in ids:
            labels["faces"][fid] = IGNORE
    elif kind == "restore":
        labels["faces"] = {f: n for f, n in labels["faces"].items() if n != IGNORE}
    elif kind == "reject":           # this face is not that person
        for fid in ids:
            if labels["faces"].get(fid) == name:
                del labels["faces"][fid]
            wrong = labels["not"].setdefault(fid, [])
            if name not in wrong:
                wrong.append(name)
    elif kind == "distinct":         # these two names are two people
        pair = sorted((name, " ".join(str(action.get("other", "")).split())[:60]))
        if pair not in labels["distinct"]:
            labels["distinct"].append(pair)
    elif kind == "sure":             # this face is named correctly
        labels["sure"] = sorted(set(labels["sure"]) | set(ids))
    elif kind == "person":
        if name not in labels["people"]:
            raise ValueError("no such person")
        info = labels["people"][name]
        for flag in ("me", "hidden"):
            if flag in action:
                info[flag] = bool(action[flag])
        new = " ".join(str(action.get("rename", "")).split())[:60]
        if new.casefold() != name.casefold():   # another person's name: merge under their spelling
            new = spelled(new)
        if new and new != name and new != IGNORE:
            labels["people"].setdefault(new, info)
            del labels["people"][name]
            labels["faces"] = {f: (new if n == name else n) for f, n in labels["faces"].items()}
            labels["not"] = {f: [new if n == name else n for n in ns] for f, ns in labels["not"].items()}
        if action.get("delete"):     # forget the person; their faces go back to the groups
            labels["people"].pop(name, None)
            labels["faces"] = {f: n for f, n in labels["faces"].items() if n != name}
    else:
        raise ValueError("unknown action")


# ---------------------------------------------------------------- review page

def review(args) -> None:
    db, emb = load_db()
    if not db["faces"]:
        sys.exit("no faces yet: run  python tools/faces.py scan")
    lock = threading.Lock()
    hosts = {f"127.0.0.1:{args.port}", f"localhost:{args.port}"}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def send(self, code, body: bytes, kind="application/json"):
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "max-age=86400" if kind == "image/jpeg" else "no-store")
            self.end_headers()
            self.wfile.write(body)

        def local(self) -> bool:
            # Only pages served from here may talk to this server.
            origin = self.headers.get("Origin")
            ok = self.headers.get("Host") in hosts and (origin is None or origin.split("//")[-1] in hosts)
            if not ok:
                self.send(403, b"{}")
            return ok

        def do_GET(self):
            if not self.local():
                return
            path = self.path.split("?")[0]
            if path == "/":
                self.send(200, REVIEW_PAGE.read_bytes(), "text/html; charset=utf-8")
            elif path == "/api/state":
                with lock:
                    body = json.dumps(state(db, emb, load_labels()), ensure_ascii=False).encode()
                self.send(200, body)
            elif re.fullmatch(r"/crop/[\w-]+\.jpg", path):
                try:
                    self.send(200, (CROPS / path[6:]).read_bytes(), "image/jpeg")
                except FileNotFoundError:
                    self.send(404, b"")
            else:
                self.send(404, b"")

        def do_POST(self):
            if not self.local():
                return
            try:
                action = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                with lock:
                    labels = load_labels()
                    apply(labels, action)
                    write_json(LABELS, labels, indent=1)
                    body = json.dumps(state(db, emb, labels), ensure_ascii=False).encode()
                self.send(200, body)
            except (ValueError, KeyError, TypeError) as error:
                self.send(400, json.dumps({"error": str(error)}).encode())

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = f"http://127.0.0.1:{args.port}/"
    print(f"naming page: {url}   (Ctrl+C to stop; then: python tools/faces.py export)")
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


# ---------------------------------------------------------------- export

def slug(name: str, taken: set) -> str:
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    base = re.sub(r"[^a-z0-9]+", "-", plain).strip("-") or "person"
    result, n = base, 2
    while result in taken:
        result, n = f"{base}-{n}", n + 1
    taken.add(result)
    return result


def export(args) -> None:
    db, emb = load_db()
    labels = load_labels()
    faces = db["faces"]
    people, groups, _, _ = arrange(db, emb, labels)
    out = PUBLIC / "people"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    rows, taken = [], set()
    for name, members in people.items():
        info = labels["people"].get(name, {})
        if info.get("me") or info.get("hidden") or not members:
            continue
        # The picture is one you named yourself when there is one, and the sharpest of those.
        best = max(members, key=lambda m: (not m[1], faces[m[0]]["score"] * faces[m[0]]["px"]))[0]
        file = slug(name, taken) + ".jpg"
        shutil.copyfile(CROPS / f"{faces[best]['id']}.jpg", out / file)
        rows.append({"name": name, "count": drinks(faces, members), "face": f"people/{file}",
                     "images": sorted({faces[i]["image"] for i, _ in members})})
    rows.sort(key=lambda r: (-r["count"], r["name"].lower()))
    write_json(PUBLIC / "people.json", {"updated": date.today().isoformat(), "people": rows})
    print(f"wrote public/people.json: {len(rows)} people")
    for row in rows[:10]:
        print(f"  {row['count']:4d}  {row['name']}")
    unnamed = sum(1 for g in groups if len(g) > 1)
    if unnamed:
        print(f"{unnamed} groups of faces still have no name (python tools/faces.py review)")


def status(args) -> None:
    db, emb = load_db()
    info = state(db, emb, load_labels())
    print(f"{info['images']} images scanned, {info['faces']} faces, {info['ignored']} ignored")
    print(f"{len(info['people'])} people named, {sum(1 for g in info['groups'] if len(g['faces']) > 1)} unnamed groups, "
          f"{sum(1 for g in info['groups'] if len(g['faces']) == 1)} single faces")
    for person in info["people"][:15]:
        flags = "".join(f" ({flag})" for flag in ("me", "hidden") if person[flag])
        print(f"  {person['count']:4d}  {person['name']}{flags}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("scan", help="fetch new images and find faces")
    p.add_argument("--limit", type=int, help="only this many new images")
    p.add_argument("--redo", action="store_true", help="forget every face found so far (names are kept by face)")
    p.set_defaults(run=scan)
    p = sub.add_parser("review", help="name people on a local page")
    p.add_argument("--port", type=int, default=PORT)
    p.add_argument("--no-browser", action="store_true")
    p.set_defaults(run=review)
    sub.add_parser("export", help="write public/people.json").set_defaults(run=export)
    sub.add_parser("status", help="counts").set_defaults(run=status)
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
