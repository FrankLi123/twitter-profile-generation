'use client'

import { useState } from 'react'
import type { GenerationResult } from '@/types/generation'

interface GenerationResultProps {
  result: GenerationResult
  onReset: () => void
}

export default function GenerationResultDisplay({ result, onReset }: GenerationResultProps) {
  const [avatarLoaded, setAvatarLoaded] = useState(false)
  const [headerLoaded, setHeaderLoaded] = useState(false)

  if (!result.success || !result.data) {
    return (
      <div className="max-w-4xl mx-auto p-6">
        <div className="bg-red-50 border border-red-200 rounded-lg p-6">
          <div className="flex items-start">
            <div className="flex-shrink-0">
              <svg className="h-5 w-5 text-red-400" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
              </svg>
            </div>
            <div className="ml-3">
              <h3 className="text-sm font-medium text-red-800">
                生成失败
              </h3>
              <div className="mt-2 text-sm text-red-700">
                <p>错误代码: {result.error?.code}</p>
                <p>错误信息: {result.error?.message}</p>
              </div>
              <div className="mt-4">
                <button
                  onClick={onReset}
                  className="bg-red-600 text-white px-4 py-2 rounded-md text-sm hover:bg-red-700 transition-colors"
                >
                  重新生成
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const { avatar_url, header_url, metadata } = result.data

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-8">
      {/* 成功提示和元数据 */}
      <div className="bg-green-50 border border-green-200 rounded-lg p-6">
        <div className="flex items-start justify-between">
          <div className="flex items-start">
            <div className="flex-shrink-0">
              <svg className="h-5 w-5 text-green-400" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
            </div>
            <div className="ml-3">
              <h3 className="text-sm font-medium text-green-800">
                生成成功！
              </h3>
              <div className="mt-2 text-sm text-green-700 space-y-1">
                <p>风格: {metadata.style} • 调色板: {metadata.palette}</p>
                <p>用时: {(metadata.generation_time_ms / 1000).toFixed(1)} 秒 • 模型: {metadata.model_used}</p>
                <p>请求ID: {metadata.request_id}</p>
              </div>
            </div>
          </div>
          <button
            onClick={onReset}
            className="bg-blue-600 text-white px-4 py-2 rounded-md text-sm hover:bg-blue-700 transition-colors"
          >
            重新生成
          </button>
        </div>
      </div>

      {/* Twitter 预览模拟 */}
      <div className="bg-white rounded-lg border border-gray-200 overflow-hidden shadow-lg">
        <div className="bg-gray-50 p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Twitter 预览</h2>
          <p className="text-sm text-gray-600">查看您的形象包在 Twitter 上的效果</p>
        </div>

        {/* Twitter 横幅模拟 */}
        <div className="relative">
          <div className="relative h-48 md:h-64 bg-gray-200 overflow-hidden">
            {!headerLoaded && (
              <div className="absolute inset-0 flex items-center justify-center bg-gray-100">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
              </div>
            )}
            <img
              src={header_url}
              alt="Twitter Header"
              className={`w-full h-full object-cover transition-opacity duration-300 ${
                headerLoaded ? 'opacity-100' : 'opacity-0'
              }`}
              onLoad={() => setHeaderLoaded(true)}
              onError={() => setHeaderLoaded(true)}
            />
            
            {/* 安全区提示线 */}
            <div className="absolute inset-0 pointer-events-none">
              <div className="absolute top-4 left-4 right-4 bottom-4 border-2 border-white border-dashed opacity-50"></div>
              <div className="absolute top-6 left-6 bg-white bg-opacity-90 text-xs px-2 py-1 rounded">
                安全区
              </div>
            </div>
          </div>

          {/* Twitter 头像模拟 */}
          <div className="absolute -bottom-12 left-6">
            <div className="relative">
              <div className="w-24 h-24 md:w-32 md:h-32 rounded-full border-4 border-white bg-gray-200 overflow-hidden shadow-lg">
                {!avatarLoaded && (
                  <div className="absolute inset-0 flex items-center justify-center bg-gray-100">
                    <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
                  </div>
                )}
                <img
                  src={avatar_url}
                  alt="Twitter Avatar"
                  className={`w-full h-full object-cover transition-opacity duration-300 ${
                    avatarLoaded ? 'opacity-100' : 'opacity-0'
                  }`}
                  onLoad={() => setAvatarLoaded(true)}
                  onError={() => setAvatarLoaded(true)}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Twitter 个人资料模拟 */}
        <div className="pt-16 p-6">
          <div className="space-y-4">
            <div>
              <h3 className="text-xl font-bold text-gray-900">您的用户名</h3>
              <p className="text-gray-500">@your_handle</p>
            </div>
            <div>
              <p className="text-gray-900">
                这里是您的 Bio 描述。展示您的个性和专业特色。
              </p>
            </div>
            <div className="flex space-x-4 text-sm text-gray-500">
              <span>📍 位置</span>
              <span>🔗 链接</span>
              <span>📅 加入时间</span>
            </div>
            <div className="flex space-x-4 text-sm">
              <span><strong className="text-gray-900">123</strong> <span className="text-gray-500">关注中</span></span>
              <span><strong className="text-gray-900">456</strong> <span className="text-gray-500">关注者</span></span>
            </div>
          </div>
        </div>
      </div>

      {/* 下载区域 */}
      <div className="bg-gray-50 rounded-lg p-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">下载您的形象包</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 头像下载 */}
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <div className="flex items-center justify-between mb-3">
              <h4 className="font-medium text-gray-900">头像 (400×400)</h4>
              <span className="text-xs text-gray-500">PNG</span>
            </div>
            <div className="mb-3">
              <img
                src={avatar_url}
                alt="Avatar Preview"
                className="w-16 h-16 rounded-full object-cover border border-gray-200"
              />
            </div>
            <a
              href={avatar_url}
              download={`twitter-avatar-${metadata.style}-${metadata.palette}.png`}
              className="inline-flex items-center px-3 py-2 border border-gray-300 shadow-sm text-sm leading-4 font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition-colors"
            >
              <svg className="h-4 w-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              下载头像
            </a>
          </div>

          {/* 横幅下载 */}
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <div className="flex items-center justify-between mb-3">
              <h4 className="font-medium text-gray-900">横幅 (1500×500)</h4>
              <span className="text-xs text-gray-500">PNG</span>
            </div>
            <div className="mb-3">
              <img
                src={header_url}
                alt="Header Preview"
                className="w-24 h-8 object-cover border border-gray-200 rounded"
              />
            </div>
            <a
              href={header_url}
              download={`twitter-header-${metadata.style}-${metadata.palette}.png`}
              className="inline-flex items-center px-3 py-2 border border-gray-300 shadow-sm text-sm leading-4 font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition-colors"
            >
              <svg className="h-4 w-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              下载横幅
            </a>
          </div>
        </div>

        <div className="mt-4 text-xs text-gray-500">
          <p>• 头像会被 Twitter 自动裁剪为圆形</p>
          <p>• 横幅在不同设备上可能会有轻微裁剪，请确保重要内容在安全区内</p>
          <p>• 图片质量已优化，可直接上传使用</p>
        </div>
      </div>
    </div>
  )
}