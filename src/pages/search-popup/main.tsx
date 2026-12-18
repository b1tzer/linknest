import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { SearchPopup } from './SearchPopup'
import '../../styles/popup.css'

const container = document.getElementById('root')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <SearchPopup />
    </StrictMode>,
  )
}
