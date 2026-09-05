import { Suspense } from 'react'
import NavRail from './components/NavRail'
import { useHashRoute } from './hooks/useHashRoute'
import { useSession } from './hooks/useSession'
import { useTheme } from './hooks/useTheme'
import AuthPage from './pages/auth'
import { AssetsPage, CharactersPage, PresetsPage, StoryboardFlowPage, WorkbenchPage } from './utils/lazyPages'

function App() {
  const [route, navigate] = useHashRoute()
  const [theme, toggleTheme] = useTheme()
  const session = useSession()

  // 本地令牌校验中:避免闪烁,先展示引导页
  if (session.status === 'checking') {
    return <div className="app-boot">正在进入穹智堂…</div>
  }
  // 未登录(或主动访问 #/auth)统一进入星穹门户
  if (session.status === 'guest' || route === 'auth') {
    return <AuthPage onAuthed={session.onAuthed} />
  }

  return (
    <div className="app-shell">
      <NavRail
        active={route}
        onNavigate={navigate}
        theme={theme}
        onToggleTheme={toggleTheme}
        user={session.user}
        onLogout={session.logout}
      />
      <div className="app-page">
        <Suspense fallback={<div className="app-boot">正在打开工作区…</div>}>
          {route === 'workbench' ? (
            <WorkbenchPage />
          ) : route === 'assets' ? (
            <AssetsPage />
          ) : route === 'presets' ? (
            <PresetsPage />
          ) : route === 'characters' ? (
            <CharactersPage />
          ) : (
            <StoryboardFlowPage />
          )}
        </Suspense>
      </div>
    </div>
  )
}

export default App
