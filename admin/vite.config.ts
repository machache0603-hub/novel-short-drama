import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'

// 环境配置统一放在仓库根目录的唯一 .env(见根目录 CLAUDE.md「环境配置」一节)
const envDir = fileURLToPath(new URL('..', import.meta.url))

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, '')
  return {
    base: mode === 'production' ? '/admin/' : '/',
    plugins: [
      react(),
      babel({ presets: [reactCompilerPreset()] })
    ],
    envDir,
    server: {
      port: Number(env.VITE_ADMIN_DEV_PORT) || 5174,
      // 开发期将 /api 请求转发到后端。保留浏览器的 Host（changeOrigin: false）：
      // 后端 AdminBoundary 在未配置 ADMIN_ORIGIN 时要求 Origin 与 Host 同主机，改写 Host 会导致后台登录被拒。
      proxy: {
        '/api': { target: env.VITE_API_PROXY_TARGET || 'http://localhost:8080', changeOrigin: false },
      },
    },
  }
})
