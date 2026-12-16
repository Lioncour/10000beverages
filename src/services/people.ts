// Who is in which picture. tools/faces.py writes public/people.json on the owner's
// PC (face recognition never runs in the browser); without the file the page simply
// has no people strip.

export interface Person {
  name: string
  count: number     // pictures the person is in
  face: string      // path of a small face picture, relative to the site root
  images: string[]  // Drive file ids
}

export async function fetchPeople(): Promise<Person[]> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}people.json`, { cache: 'no-cache' })
    if (!response.ok) return []
    const data = await response.json()
    return Array.isArray(data.people) ? data.people : []
  } catch {
    return []
  }
}
