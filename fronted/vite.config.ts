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
    plugins: [
      react(),
      babel({ presets: [reactCompilerPreset()] })
    ],
    envDir,
    server: {
      port: Number(env.VITE_DEV_PORT) || 5173,
      // 开发期将 /api 请求转发到后端
      proxy: {
        '/api': env.VITE_API_PROXY_TARGET || 'http://localhost:8080',
      },
    },
  }
})
