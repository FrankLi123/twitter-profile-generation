import { featureFlags } from '@/lib/env'

export default function HomePage() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-8">
      <div className="max-w-4xl w-full text-center space-y-8">
        <h1 className="text-4xl md:text-6xl font-bold text-balance">
          一键生成 Twitter 形象包
        </h1>
        
        <p className="text-lg md:text-xl text-muted-foreground max-w-2xl mx-auto">
          10 秒内得到成套且一致的头像、横幅、名字和 Bio。
          专为 Twitter/X 优化，导出即用。
        </p>

        <div className="space-y-4">
          <div className="bg-gray-100 dark:bg-gray-800 rounded-lg p-6">
            <h2 className="text-xl font-semibold mb-4">应用状态</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className="space-y-2">
                <div className="flex justify-between">
                  <span>环境:</span>
                  <span className="font-mono">{process.env.NODE_ENV}</span>
                </div>
                <div className="flex justify-between">
                  <span>假数据模式:</span>
                  <span className={`font-mono ${featureFlags.FAKE_PROVIDER ? 'text-green-600' : 'text-red-600'}`}>
                    {featureFlags.FAKE_PROVIDER ? '✓ 启用' : '✗ 禁用'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>直连 Fal:</span>
                  <span className={`font-mono ${featureFlags.FAL_DIRECT ? 'text-green-600' : 'text-gray-500'}`}>
                    {featureFlags.FAL_DIRECT ? '✓ 启用' : '○ 禁用'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>任务系统:</span>
                  <span className={`font-mono ${featureFlags.JOBS ? 'text-green-600' : 'text-gray-500'}`}>
                    {featureFlags.JOBS ? '✓ 启用' : '○ 禁用'}
                  </span>
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex justify-between">
                  <span>存储方式:</span>
                  <span className="font-mono">{featureFlags.ASSET_STORE}</span>
                </div>
                <div className="flex justify-between">
                  <span>预览功能:</span>
                  <span className={`font-mono ${featureFlags.PREVIEW ? 'text-green-600' : 'text-gray-500'}`}>
                    {featureFlags.PREVIEW ? '✓ 启用' : '○ 禁用'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>异步处理:</span>
                  <span className={`font-mono ${featureFlags.ASYNC ? 'text-green-600' : 'text-gray-500'}`}>
                    {featureFlags.ASYNC ? '✓ 启用' : '○ 禁用'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>付费功能:</span>
                  <span className={`font-mono ${featureFlags.PAYWALL ? 'text-green-600' : 'text-gray-500'}`}>
                    {featureFlags.PAYWALL ? '✓ 启用' : '○ 禁用'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="text-sm text-muted-foreground">
            当前处于 <strong>S0 基础壳</strong> 阶段 - 应用骨架已就绪，等待功能开发。
          </div>

          <div className="space-x-4">
            <button 
              className="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
              disabled
            >
              开始生成 (即将推出)
            </button>
            <a 
              href="/api/health" 
              className="inline-block px-6 py-3 border border-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
            >
              检查系统状态
            </a>
          </div>
        </div>
      </div>
    </main>
  )
}