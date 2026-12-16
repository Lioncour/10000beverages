import { useEffect, useRef, useState } from 'react'

export interface Image {
  id: string
  url: string
  full: string
  name: string
  date: string
  number: number // 1 = the first beverage
}

interface Props {
  image: Image
  onClick: (image: Image) => void
}

// One square of the grid. The picture is only fetched once the square is near the
// viewport: there are well over a thousand of them.
export default function ImageItem({ image, onClick }: Props) {
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: '400px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      className={`image-container ${failed ? 'image-load-error' : ''}`}
      onClick={() => !failed && onClick(image)}
    >
      {visible && !failed && (
        <img src={image.url} alt={image.name} onError={() => setFailed(true)} />
      )}
      {failed && <div className="image-error-overlay">no picture</div>}
      <div className="image-number">#{image.number}</div>
    </div>
  )
}
