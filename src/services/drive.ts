// The pictures live in a public Google Drive folder, listed with an API key.

const GOOGLE_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY
const FOLDER_ID = import.meta.env.VITE_GOOGLE_DRIVE_FOLDER_ID

interface DriveFile {
  id: string
  name: string
  thumbnailLink?: string
  createdTime?: string
  modifiedTime?: string
}

export interface DriveImage {
  id: string
  url: string   // for the grid
  full: string  // for the enlarged view
  name: string
  date: string  // DD.MM.YYYY
}

const pad = (n: number) => String(n).padStart(2, '0')

// The date is in the file name when the camera wrote it there (YYYYMMDD_HHMMSS),
// otherwise the file's modified or created time.
function dateOf(file: DriveFile): string {
  const inName = file.name.match(/^(\d{4})(\d{2})(\d{2})_/)
  if (inName) return `${inName[3]}.${inName[2]}.${inName[1]}`
  const stamp = file.modifiedTime || file.createdTime
  if (!stamp) return ''
  const d = new Date(stamp)
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`
}

const sized = (file: DriveFile, size: number) =>
  file.thumbnailLink?.replace(/=s\d+$/, `=s${size}`)
  || `https://drive.google.com/thumbnail?id=${file.id}&sz=w${size}`

export async function fetchImages(): Promise<DriveImage[]> {
  if (!GOOGLE_API_KEY || !FOLDER_ID) {
    console.error('Missing VITE_GOOGLE_API_KEY or VITE_GOOGLE_DRIVE_FOLDER_ID')
    return []
  }
  try {
    const files: DriveFile[] = []
    let pageToken: string | undefined
    do {
      const params = new URLSearchParams({
        q: `'${FOLDER_ID}' in parents and mimeType contains 'image/' and trashed = false`,
        fields: 'nextPageToken,files(id,name,thumbnailLink,createdTime,modifiedTime)',
        pageSize: '1000',
        key: GOOGLE_API_KEY,
      })
      if (pageToken) params.set('pageToken', pageToken)
      const response = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`)
      if (!response.ok) {
        throw new Error(`Google Drive answered ${response.status}`)
      }
      const data = await response.json()
      files.push(...(data.files ?? []))
      pageToken = data.nextPageToken
    } while (pageToken)

    return files.map(file => ({
      id: file.id,
      name: file.name,
      url: sized(file, 600),
      full: sized(file, 1600),
      date: dateOf(file),
    }))
  } catch (error) {
    console.error('Error fetching images:', error)
    return []
  }
}
