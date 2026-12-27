import { useState } from 'react'

type Props = {
  /** Adds the link, or says why it can't. */
  onAdd: (link: string) => string | null
}

/** Asks for a link to a picture, a pin or a page. */
export function AddLink({ onAdd }: Props) {
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  return (
    <form
      className="link-form"
      onSubmit={(e) => {
        e.preventDefault()
        setError(onAdd(link) ?? '')
      }}
    >
      <h2>Add an image from a link</h2>
      <div className="add">
        <input
          autoFocus value={link} inputMode="url" placeholder="Paste a link" aria-label="Link to an image, a pin or a page" aria-describedby="link-help"
          onChange={(e) => {
            setLink(e.target.value)
            setError('')
          }}
        />
        <button className="submit" disabled={!link.trim()}>Add</button>
      </div>
      {error ? <em id="link-help" role="alert">{error}</em> : <small id="link-help">An image address shows the image. A page becomes a card with its link.</small>}
    </form>
  )
}
