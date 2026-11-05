import { Suspense } from 'react'
import studioStyles from './styles/studioTheme.module.css'
import NavRail from './components/NavRail'
import Wallet from './components/Wallet'
import { useHashRoute } from './hooks/useHashRoute'
import { useSession } from './hooks/useSession'
import { useTheme } from './hooks/useTheme'
import AuthPage from './pages/auth'
import { ApiAccessPage, AssetsPage, CharactersPage, DocsPage, PresetsPage, StoryboardFlowPage, WorkbenchPage } from './utils/lazyPages'

function App() {
  const [route, navigate] = useHashRoute()
  const [theme, toggleTheme] = useTheme()
  const session = useSession()

  // 本地令牌校验中:避免闪烁,先展示引导页
  if (session.status === 'checking') {
    return <div className="app-boot">正在进入漫剧造梦场…</div>
  }
  // 未登录(或主动访问 #/auth)统一进入星穹门户
  if (session.status === 'guest' || route === 'auth') {
    return <AuthPage onAuthed={session.onAuthed} />
  }

  return (
    <div className="app-shell">
      {route !== 'storyboard-flow' && <NavRail
        active={route}
        onNavigate={navigate}
        theme={theme}
        onToggleTheme={toggleTheme}
        user={session.user}
        onLogout={session.logout}
      />}
      {route === 'storyboard-flow' && <Wallet key={session.user?.id} />}
      <div className={`app-page ${route === 'storyboard-flow' ? 'app-page-canvas' : 'app-page-content'} ${route !== 'storyboard-flow' ? studioStyles.studio : ''}`}>
        <Suspense fallback={<div className="app-boot">正在打开工作区…</div>}>
          {route === 'workbench' ? (
            <WorkbenchPage />
          ) : route === 'assets' ? (
            <AssetsPage />
          ) : route === 'presets' ? (
            <PresetsPage />
          ) : route === 'characters' ? (
            <CharactersPage />
          ) : route === 'docs' ? (
            <DocsPage />
          ) : route === 'api-access' ? (
            <ApiAccessPage key={session.user?.id} />
          ) : (
            <StoryboardFlowPage key={session.user?.id} userId={session.user?.id} theme={theme} onToggleTheme={toggleTheme} />
          )}
        </Suspense>
      </div>
    </div>
  )
}

export default App
