# 10000beverages

A visual diary of beverages I drink, one at a time.

## What is this?

I'm documenting every unique beverage I consume through photographs. The images are stored in Google Drive and displayed here chronologically.

## Tech Stack

- React + TypeScript
- Vite
- Google Drive API for image storage
- Python + OpenCV (on my own PC) for the face recognition

## View the Site

Visit [10000beverages.no](https://10000beverages.no)

## Features

- **Chronological Display**: Beverages are shown in the order they were consumed.
- **Responsive Gallery**: A responsive web design that adapts to any device, ensuring a great viewing experience on both mobiles and desktops.
- **Google Drive Integration**: Images are stored and managed in Google Drive, allowing for easy updates and management.

- **Most drinks with**: who is in the pictures, counted per person; click someone to see only the beverages you had together.

## Development

To set up the project locally, run the following commands:

```bash
npm install
npm run dev
```

This will install all necessary dependencies and start a local development server.

## Contributing

Contributions are welcome! If you have suggestions or improvements, please fork the repository and submit a pull request.

## License

This project is open-sourced under the MIT license. Feel free to use it as you wish.

## Setup

Create `.env` with the Drive API key and the id of the (public) Drive folder:

```
VITE_GOOGLE_API_KEY=your_drive_api_key
VITE_GOOGLE_DRIVE_FOLDER_ID=your_folder_id
```

The same two values are repository secrets for the Pages workflow.

## Who do I drink with?

Face recognition runs on my own PC, not in the browser and not at Google.
`tools/faces.py` fetches the pictures, finds the faces (OpenCV YuNet), makes a face
print of each (SFace) and groups the ones that look alike. I name the groups on a
local page, and only the result goes to the site.

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -r tools/requirements.txt   # once

.venv/Scripts/python tools/faces.py scan      # new pictures only; the first run takes a minute or two
.venv/Scripts/python tools/faces.py review    # name people at http://127.0.0.1:8765/
.venv/Scripts/python tools/faces.py export    # writes public/people.json and public/people/*.jpg
```

Then commit `public/people.json` and `public/people/` and push.

- Face crops, face prints and the names live in `.faces/`, which git ignores.
  `.faces/labels.json` is the naming work: keep a copy of it.
- Only people with a name are exported, and not the ones marked "Dette er meg" or
  "Skjul på nettsiden". The site is public: use first names or nicknames.
- New faces that look like someone already named are counted for that person
  (dashed frame on the review page); click one to say it is somebody else.
- The review page starts with a task list: names that look like one person, a
  person named twice in one picture, doubtful faces, suggestions to answer yes or
  no, and the groups and single faces still without a name.
