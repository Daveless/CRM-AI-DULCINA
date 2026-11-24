import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './ui/theme.css'
import App from './App.tsx'
import AuthGate from './components/AuthGate.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthGate>{(session) => <App userEmail={session.user.email ?? ""} />}</AuthGate>
  </StrictMode>,
)
