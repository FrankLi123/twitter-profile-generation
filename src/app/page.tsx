'use client'

import { useState, useEffect } from 'react'
import { featureFlags } from '@/lib/env'
import GenerationForm from '@/components/generation-form'
import GenerationResultDisplay from '@/components/generation-result'
import type { GenerationRequest, GenerationResult } from '@/types/generation'

export default function HomePage() {
  const [isGenerating, setIsGenerating] = useState(false)
  const [result, setResult] = useState<GenerationResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showDebugInfo, setShowDebugInfo] = useState(false)
  const [clientFeatureFlags, setClientFeatureFlags] = useState<any>(null)
  const [isClient, setIsClient] = useState(false)

  // 客户端水合完成后加载 feature flags
  useEffect(() => {
    setIsClient(true)
    setClientFeatureFlags(featureFlags)
  }, [])

  const handleGenerate = async (request: GenerationRequest) => {
    setIsGenerating(true)
    setError(null)
    setResult(null)

    try {
      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(request),
      })

      const data = await response.json()
      
      if (!response.ok) {
        setError(data.error?.message || '生成失败，请重试')
        return
      }

      // S3 阶段：如果返回了 job_id，开始轮询
      if (data.job_id) {
        await pollJobStatus(data.job_id)
      } else {
        // S1 阶段：直接返回结果
        setResult(data)
      }
    } catch (err) {
      console.error('Generation error:', err)
      setError('网络错误，请检查连接后重试')
    } finally {
      setIsGenerating(false)
    }
  }

  const pollJobStatus = async (jobId: string) => {
    const maxAttempts = 30 // 最多等待 30 次（约 60 秒）
    let attempts = 0

    const poll = async (): Promise<void> => {
      try {
        attempts++
        const response = await fetch(`/api/jobs/${jobId}`)
        const data = await response.json()

        if (!response.ok) {
          throw new Error(data.error?.message || 'Job 查询失败')
        }

        const job = data.job
        
        if (job.status === 'SUCCEEDED') {
          // 转换 Job 结果为前端期望的格式
          setResult({
            success: true,
            data: {
              avatar_url: job.result.avatar_url,
              header_url: job.result.header_url,
              metadata: job.result.metadata,
              assets: job.result.assets, // S3 新增：资产信息
            },
            stage: data.stage,
          })
          return
        } else if (job.status === 'FAILED') {
          throw new Error(job.error?.message || '生成失败')
        } else if (job.status === 'RUNNING' || job.status === 'CREATED') {
          // 继续轮询
          if (attempts < maxAttempts) {
            setTimeout(() => poll(), 2000) // 每 2 秒查询一次
          } else {
            throw new Error('生成超时，请重试')
          }
        }
      } catch (err) {
        console.error('Job polling error:', err)
        setError(err instanceof Error ? err.message : '生成失败，请重试')
      }
    }

    await poll()
  }

  const handleReset = () => {
    setResult(null)
    setError(null)
  }

  const canGenerate = isClient && clientFeatureFlags ? 
    (clientFeatureFlags.FAL_DIRECT || clientFeatureFlags.FAKE_PROVIDER || clientFeatureFlags.JOBS) : 
    false

  return (
    <main className="min-h-screen bg-gray-50">
      {/* 头部 */}
      <div className="bg-white shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="text-center space-y-4">
            <h1 className="text-4xl md:text-5xl font-bold text-gray-900">
              一键生成 Twitter 形象包
            </h1>
            <p className="text-lg md:text-xl text-gray-600 max-w-3xl mx-auto">
              10 秒内得到成套且一致的头像、横幅。
              专为 Twitter/X 优化，导出即用。
            </p>
            
            {/* 阶段指示器 */}
            <div className="inline-flex items-center px-3 py-1 rounded-full text-sm bg-green-100 text-green-800">
              <span className="w-2 h-2 bg-green-600 rounded-full mr-2"></span>
              {isClient && clientFeatureFlags?.ASSET_STORE === 'R2' ? 'S3 阶段 - R2 存储 + 预签名' : 'S2 阶段 - Job 系统'}
            </div>
          </div>
        </div>
      </div>

      {/* 主内容 */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {!canGenerate ? (
          // 服务不可用状态
          <div className="max-w-2xl mx-auto">
            <div className="bg-red-50 border border-red-200 rounded-lg p-6 text-center">
              <div className="flex justify-center mb-4">
                <svg className="h-12 w-12 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.732-.833-2.5 0L4.268 15.5c-.77.833.192 2.5 1.732 2.5z" />
                </svg>
              </div>
              <h3 className="text-lg font-medium text-red-800 mb-2">
                生成服务暂不可用
              </h3>
              <p className="text-red-700 mb-4">
                需要启用 FAL_DIRECT 或 FAKE_PROVIDER 功能标志
              </p>
              <button
                onClick={() => setShowDebugInfo(!showDebugInfo)}
                className="text-sm text-red-600 hover:text-red-800 underline"
              >
                {showDebugInfo ? '隐藏' : '显示'}调试信息
              </button>
            </div>

            {showDebugInfo && (
              <div className="mt-4 bg-gray-100 rounded-lg p-6">
                <h4 className="text-sm font-medium text-gray-900 mb-3">当前功能标志状态</h4>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div className="space-y-2">
                    <div className="flex justify-between">
                      <span>假数据模式:</span>
                      <span className={`font-mono ${clientFeatureFlags?.FAKE_PROVIDER ? 'text-green-600' : 'text-red-600'}`}>
                        {clientFeatureFlags?.FAKE_PROVIDER ? '✓ 启用' : '✗ 禁用'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>直连 Fal:</span>
                      <span className={`font-mono ${clientFeatureFlags?.FAL_DIRECT ? 'text-green-600' : 'text-red-600'}`}>
                        {clientFeatureFlags?.FAL_DIRECT ? '✓ 启用' : '✗ 禁用'}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between">
                      <span>环境:</span>
                      <span className="font-mono">{process.env.NODE_ENV}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>阶段:</span>
                      <span className="font-mono">S1</span>
                    </div>
                  </div>
                </div>
                
                <div className="mt-4 p-3 bg-yellow-50 border border-yellow-200 rounded">
                  <p className="text-xs text-yellow-800">
                    <strong>提示:</strong> 请检查环境变量配置，确保 FF_FAKE_PROVIDER=true 或 FF_FAL_DIRECT=true
                  </p>
                </div>
              </div>
            )}
          </div>
        ) : result ? (
          // 显示生成结果
          <GenerationResultDisplay result={result} onReset={handleReset} />
        ) : (
          // 显示生成表单
          <GenerationForm
            onGenerate={handleGenerate}
            isGenerating={isGenerating}
            result={result}
            error={error}
          />
        )}
      </div>

      {/* 页脚信息 */}
      <div className="bg-white border-t border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="text-center text-sm text-gray-500 space-y-2">
            <p>
              当前版本: S1 阶段 | 
              服务状态: {canGenerate ? '可用' : '不可用'} |
              {isClient && clientFeatureFlags?.FAKE_PROVIDER && ' 演示模式 |'}
              <a href="/api/health" className="text-blue-600 hover:text-blue-800 ml-1">
                系统状态
              </a>
            </p>
            <p>生成的图像仅供个人使用，请遵守相关服务条款</p>
          </div>
        </div>
      </div>
    </main>
  )
}