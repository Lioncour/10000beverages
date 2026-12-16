import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchImages } from './services/drive'
import { fetchPeople, Person } from './services/people'
import ImageItem, { Image } from './components/ImageItem'
import { updateFavicon } from '../public/favicon'
import './App.css'

const TOP_PEOPLE = 8
const OWNER = 'Anders' // whose beverages these are

// A person's square: face, rank, name and the number of pictures
function PersonTile({ person, rank, selected, onClick }: {
  person: Person
  rank: number
  selected: boolean
  onClick: () => void
}) {
  return (
    <button
      className={`person-tile ${selected ? 'selected' : ''}`}
      onClick={onClick}
      title={selected ? 'Show all beverages' : `Show the ${person.count} with ${person.name}`}
    >
      <img src={`${import.meta.env.BASE_URL}${person.face}`} alt="" loading="lazy" />
      <span className="person-rank">{rank}</span>
      <span className="person-name">{person.name}</span>
      <span className="person-count">{person.count}</span>
    </button>
  )
}

// DD.MM.YYYY → a number that sorts by date
function dayNumber(date: string): number {
  const [day, month, year] = date.split('.').map(Number)
  return new Date(year, month - 1, day).getTime() || 0
}

function App() {
  const [images, setImages] = useState<Image[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedImage, setSelectedImage] = useState<Image | null>(null)
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null)
  const [showEveryone, setShowEveryone] = useState(false)

  useEffect(() => {
    fetchPeople().then(setPeople)
    fetchImages()
      .then(fetched => {
        // Newest first; the oldest beverage is #1
        const sorted = fetched
          .sort((a, b) => dayNumber(b.date) - dayNumber(a.date))
          .map((image, index) => ({ ...image, number: fetched.length - index }))
        setImages(sorted)
        if (sorted.length > 0) updateFavicon(sorted[0].url)
      })
      .finally(() => setLoading(false))
  }, [])

  // Only people in pictures that still exist, counted on those pictures
  const ranking = useMemo(() => {
    const known = new Set(images.map(image => image.id))
    return people
      .map(person => ({ ...person, images: person.images.filter(id => known.has(id)) }))
      .map(person => ({ ...person, count: person.images.length }))
      .filter(person => person.count > 0)
      .sort((a, b) => b.count - a.count)
  }, [people, images])

  const person = ranking.find(p => p.name === selectedPerson) ?? null

  const shown = useMemo(() => {
    if (!person) return images
    const theirs = new Set(person.images)
    return images.filter(image => theirs.has(image.id))
  }, [images, person])

  const peopleIn = useCallback(
    (image: Image) => ranking.filter(p => p.images.includes(image.id)).map(p => p.name),
    [ranking]
  )

  const handleKeyPress = useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape') setShowEveryone(false)
    if (!selectedImage) return
    const index = shown.findIndex(image => image.id === selectedImage.id)
    if (e.key === 'ArrowRight' && index !== -1 && index < shown.length - 1) {
      setSelectedImage(shown[index + 1])
    } else if (e.key === 'ArrowLeft' && index > 0) {
      setSelectedImage(shown[index - 1])
    } else if (e.key === 'Escape') {
      setSelectedImage(null)
    }
  }, [selectedImage, shown])

  useEffect(() => {
    window.addEventListener('keydown', handleKeyPress)
    return () => window.removeEventListener('keydown', handleKeyPress)
  }, [handleKeyPress])

  if (loading) return <div className="loading">Loading beverages...</div>

  return (
    <div className="container">
      <div className="image-grid">
        <div className="counter-container">
          <div className="counter">
            <span className="current">{person ? shown.length : images.length}</span>
            <span className="total">/{person ? images.length : 10000}</span>
            <span className="label">{person ? `with ${person.name}` : 'beverages'}</span>
          </div>
        </div>
        {/* Most drinks with: a framed panel at the top right, two rows of four */}
        {ranking.length > 0 && <div className="top-people">
          <div className="top-people-head">
            <h2 className="top-people-title">Most drinks with</h2>
            {person && (
              <button className="top-people-button" onClick={() => setSelectedPerson(null)}>
                &times; {person.name}
              </button>
            )}
            <button className="top-people-button" onClick={() => setShowEveryone(true)}>
              See everyone who drinks with {OWNER} ({ranking.length})
            </button>
          </div>
          {ranking.slice(0, TOP_PEOPLE).map((p, index) => (
            <PersonTile
              key={p.name}
              person={p}
              rank={index + 1}
              selected={p.name === selectedPerson}
              onClick={() => setSelectedPerson(p.name === selectedPerson ? null : p.name)}
            />
          ))}
        </div>}
        {shown.map(image => (
          <ImageItem key={image.id} image={image} onClick={setSelectedImage} />
        ))}
      </div>

      {showEveryone && (
        <div className="modal" onClick={() => setShowEveryone(false)}>
          <div className="everyone" onClick={e => e.stopPropagation()}>
            <button
              className="modal-close-button"
              onClick={() => setShowEveryone(false)}
              aria-label="Close"
            >
              &times;
            </button>
            <h2 className="top-people-title">Everyone who drinks with {OWNER}</h2>
            <div className="everyone-grid">
              {ranking.map((p, index) => (
                <PersonTile
                  key={p.name}
                  person={p}
                  rank={index + 1}
                  selected={p.name === selectedPerson}
                  onClick={() => {
                    setSelectedPerson(p.name)
                    setShowEveryone(false)
                    window.scrollTo({ top: 0 })
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {selectedImage && (
        <div className="modal" onClick={() => setSelectedImage(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <button
              className="modal-close-button"
              onClick={() => setSelectedImage(null)}
              aria-label="Close"
            >
              &times;
            </button>
            <img src={selectedImage.full} alt={selectedImage.name} />
            <div className="modal-info">
              <span className="modal-date">{selectedImage.date}</span>
              <span className="modal-people">{peopleIn(selectedImage).join(', ')}</span>
              <span className="modal-number">#{selectedImage.number}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
