import { Suspense } from 'react'
import studioStyles from './styles/studioTheme.module.css'
import NavRail from './components/NavRail'
import PageLoading from './components/PageLoading'
import { useHashRoute } from './hooks/useHashRoute'
import { useSession } from './hooks/useSession'
import { useTheme } from './hooks/useTheme'
import { AgentAccountContext } from './components/Agent/logic/accountContext'
import AuthPage from './pages/auth'
import { ApiAccessPage, AssetsPage, CharactersPage, DocsPage, PresetsPage, StoryboardFlowPage } from './utils/lazyPages'

function App() {
  const [route, navigate] = useHashRoute()
  const [theme, toggleTheme] = useTheme()
  const session = useSession()

  // 本地令牌校验中:避免闪烁,先展示引导页
  if (session.status === 'checking') {
    return <PageLoading label={route === 'storyboard-flow' ? '正在打开画布…' : '正在加载…'} />
  }
  // 未登录(或主动访问 #/auth)统一进入星穹门户
  if (session.status === 'guest' || route === 'auth') {
    return <AuthPage onAuthed={session.onAuthed} />
  }

  return (
    <AgentAccountContext value={{ user: session.user, theme, onToggleTheme: toggleTheme, onLogout: session.logout }}><div className="app-shell">
      {route !== 'storyboard-flow' && <NavRail
        active={route}
        onNavigate={navigate}
        theme={theme}
        onToggleTheme={toggleTheme}
        user={session.user}
        onLogout={session.logout}
      />}
      <div className={`app-page ${route === 'storyboard-flow' ? 'app-page-canvas' : 'app-page-content'} ${route !== 'storyboard-flow' ? studioStyles.studio : ''}`}>
        <Suspense fallback={<PageLoading label={route === 'storyboard-flow' ? '正在打开画布…' : '正在加载…'} />}>
          {route === 'assets' ? (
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
    </div></AgentAccountContext>
  )
}

export default App
