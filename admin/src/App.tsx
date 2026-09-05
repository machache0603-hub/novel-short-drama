import { useSession } from './hooks/useSession'
import DashboardPage from './pages/dashboard'
import LoginPage from './pages/login'

function App() {
  const session = useSession()

  if (session.status === 'checking') {
    return <div className="app-boot">正在进入管理工作站…</div>
  }
  if (session.status === 'guest' || !session.user) {
    return <LoginPage onAuthed={session.onAuthed} />
  }
  return <DashboardPage user={session.user} onLogout={session.logout} />
}

export default App
