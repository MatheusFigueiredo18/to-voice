import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Notice, NoticeAction } from '../../main/meetingText'
import './notice.css'

function NoticeCard(): JSX.Element | null {
  const [notice, setNotice] = useState<Notice | null>(null)

  useEffect(() => {
    const off = window.toVoice.onNotice(setNotice)
    window.toVoice.noticeReady()
    return off
  }, [])

  if (!notice) return null

  // some já no clique: um duplo clique não pode responder ao aviso seguinte
  const answer = (action: NoticeAction['action'] | 'close'): void => {
    setNotice(null)
    window.toVoice.noticeAction(action)
  }

  return (
    <div className="card" role="alertdialog" aria-labelledby="notice-title" aria-describedby="notice-body">
      <header>
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3.5 22 20.5H2L12 3.5Z" />
          <path className="mark" d="M12 10v5M12 17.6v.1" />
        </svg>
        <h1 id="notice-title">{notice.title}</h1>
        <button type="button" className="close" aria-label="Fechar" onClick={() => answer('close')}>
          ✕
        </button>
      </header>
      <p id="notice-body">{notice.body}</p>
      <footer>
        <button type="button" className="secondary" onClick={() => answer(notice.secondary.action)}>
          {notice.secondary.label}
        </button>
        <button type="button" className="primary" onClick={() => answer(notice.primary.action)}>
          {notice.primary.label}
        </button>
      </footer>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<NoticeCard />)
