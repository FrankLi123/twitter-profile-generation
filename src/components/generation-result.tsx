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
  const [isExporting, setIsExporting] = useState(false)
  const [exportResult, setExportResult] = useState<any>(null)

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

  const { avatar_url, header_url, metadata, assets } = result.data

  // 从assets中提取name和bio
  const nameAsset = assets?.find(asset => asset.type === 'name')
  const bioAsset = assets?.find(asset => asset.type === 'bio')
  const generatedName = nameAsset?.content || '您的用户名'
  const generatedBio = bioAsset?.content || '这里是您的 Bio 描述。展示您的个性和专业特色。'

  // 导出功能
  const handleExport = async () => {
    // 使用metadata.request_id或从assets中提取job_id
    const jobId = metadata.request_id || assets?.[0]?.job_id
    if (!jobId) return
    
    setIsExporting(true)
    try {
      const response = await fetch(`/api/export/${jobId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          format: 'individual',
          include_metadata: true,
          filename_prefix: `twitter_profile_${metadata.style}_${metadata.palette}`,
        }),
      })

      if (response.ok) {
        const exportData = await response.json()
        setExportResult(exportData.data)
      } else {
        console.error('Export failed:', response.statusText)
      }
    } catch (error) {
      console.error('Export error:', error)
    } finally {
      setIsExporting(false)
    }
  }

  // 下载文件
  const downloadFile = (file: any) => {
    if (file.type === 'name' || file.type === 'bio') {
      // 处理文本文件下载
      const content = file.type === 'name' ? generatedName : generatedBio
      const blob = new Blob([content], { type: 'text/plain' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = file.filename
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } else if (file.url) {
      // 图片文件需要通过fetch下载（解决CORS问题）
      downloadImage(file.url, file.filename)
    } else {
      console.error('File has no URL:', file)
    }
  }

  // 下载图片文件（解决CORS问题）
  const downloadImage = async (imageUrl: string, filename: string) => {
    try {
      console.log('Starting download:', imageUrl, filename)
      
      const response = await fetch(imageUrl, { 
        mode: 'cors',
        cache: 'no-cache',
        credentials: 'omit'
      })
      
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }
      
      const blob = await response.blob()
      console.log('Blob created:', blob.size, 'bytes')
      
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename || 'download'
      a.style.display = 'none'
      document.body.appendChild(a)
      
      // 确保文件下载
      a.click()
      
      // 清理
      setTimeout(() => {
        document.body.removeChild(a)
        URL.revokeObjectURL(url)
      }, 100)
      
      console.log('Download initiated successfully')
      
    } catch (error) {
      console.error('Download failed:', error)
      alert(`下载失败: ${error.message}。图片将在新窗口中打开。`)
      // 回退到直接打开链接
      window.open(imageUrl, '_blank')
    }
  }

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
                {metadata.naming_enabled && (
                  <p>命名生成: {metadata.naming_success ? '✅ 成功' : '❌ 失败'}</p>
                )}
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
              <h3 className="text-xl font-bold text-gray-900">{generatedName}</h3>
              <p className="text-gray-500">@{generatedName.toLowerCase().replace(/\s+/g, '_')}</p>
              {nameAsset && (
                <div className="mt-1 text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded inline-block">
                  🤖 AI生成的用户名
                </div>
              )}
            </div>
            <div>
              <p className="text-gray-900">
                {generatedBio}
              </p>
              {bioAsset && (
                <div className="mt-2 text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded inline-block">
                  🤖 AI生成的简介
                </div>
              )}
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
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900">下载您的形象包</h3>
          <button
            onClick={handleExport}
            disabled={isExporting}
            className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {isExporting ? (
              <>
                <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                生成下载链接...
              </>
            ) : (
              <>
                <svg className="h-4 w-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                打包下载
              </>
            )}
          </button>
        </div>

        {exportResult ? (
          <div className="space-y-4">
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <h4 className="font-medium text-blue-900 mb-2">📦 打包完成！点击下载各个文件：</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {exportResult.files.map((file: any, index: number) => (
                  <button
                    key={index}
                    onClick={() => downloadFile(file)}
                    className="flex items-center justify-between p-3 bg-white border border-blue-200 rounded-lg hover:bg-blue-50 transition-colors text-left"
                  >
                    <div className="flex items-center space-x-2">
                      <span className="text-lg">
                        {file.type === 'avatar' ? '👤' : 
                         file.type === 'header' ? '🖼️' : 
                         file.type === 'name' ? '📝' : 
                         file.type === 'bio' ? '💬' : '📄'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-gray-900 truncate">
                          {file.type === 'avatar' ? '头像' : 
                           file.type === 'header' ? '横幅' : 
                           file.type === 'name' ? '用户名' : 
                           file.type === 'bio' ? '简介' : '元数据'}
                        </p>
                        <p className="text-xs text-gray-500 truncate">{file.filename}</p>
                      </div>
                    </div>
                    <svg className="h-4 w-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                    </svg>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 头像下载 */}
            <div className="bg-white rounded-lg border border-gray-200 p-4">
              <div className="flex items-center justify-between mb-3">
                <h4 className="font-medium text-gray-900">头像</h4>
                <span className="text-xs text-gray-500">PNG</span>
              </div>
              <div className="mb-3">
                <img
                  src={avatar_url}
                  alt="Avatar Preview"
                  className="w-16 h-16 rounded-full object-cover border border-gray-200 mx-auto"
                />
              </div>
              <button
                onClick={() => downloadImage(avatar_url, `twitter-avatar-${metadata.style}-${metadata.palette}.png`)}
                className="w-full inline-flex items-center justify-center px-3 py-2 border border-gray-300 shadow-sm text-sm leading-4 font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition-colors"
              >
                <svg className="h-4 w-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                下载
              </button>
            </div>

            {/* 横幅下载 */}
            <div className="bg-white rounded-lg border border-gray-200 p-4">
              <div className="flex items-center justify-between mb-3">
                <h4 className="font-medium text-gray-900">横幅</h4>
                <span className="text-xs text-gray-500">PNG</span>
              </div>
              <div className="mb-3">
                <img
                  src={header_url}
                  alt="Header Preview"
                  className="w-full h-8 object-cover border border-gray-200 rounded"
                />
              </div>
              <button
                onClick={() => downloadImage(header_url, `twitter-header-${metadata.style}-${metadata.palette}.png`)}
                className="w-full inline-flex items-center justify-center px-3 py-2 border border-gray-300 shadow-sm text-sm leading-4 font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition-colors"
              >
                <svg className="h-4 w-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                下载
              </button>
            </div>

            {/* 用户名下载 */}
            {nameAsset && (
              <div className="bg-white rounded-lg border border-gray-200 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="font-medium text-gray-900">用户名</h4>
                  <span className="text-xs text-gray-500">TXT</span>
                </div>
                <div className="mb-3">
                  <div className="bg-gray-50 rounded p-2 text-center">
                    <p className="text-sm font-medium text-gray-900">{generatedName}</p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    const blob = new Blob([generatedName], { type: 'text/plain' })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `twitter-username-${metadata.style}-${metadata.palette}.txt`
                    document.body.appendChild(a)
                    a.click()
                    document.body.removeChild(a)
                    URL.revokeObjectURL(url)
                  }}
                  className="w-full inline-flex items-center justify-center px-3 py-2 border border-gray-300 shadow-sm text-sm leading-4 font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition-colors"
                >
                  <svg className="h-4 w-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  下载
                </button>
              </div>
            )}

            {/* Bio下载 */}
            {bioAsset && (
              <div className="bg-white rounded-lg border border-gray-200 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="font-medium text-gray-900">简介</h4>
                  <span className="text-xs text-gray-500">TXT</span>
                </div>
                <div className="mb-3">
                  <div className="bg-gray-50 rounded p-2">
                    <p className="text-xs text-gray-700 line-clamp-3">{generatedBio}</p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    const blob = new Blob([generatedBio], { type: 'text/plain' })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `twitter-bio-${metadata.style}-${metadata.palette}.txt`
                    document.body.appendChild(a)
                    a.click()
                    document.body.removeChild(a)
                    URL.revokeObjectURL(url)
                  }}
                  className="w-full inline-flex items-center justify-center px-3 py-2 border border-gray-300 shadow-sm text-sm leading-4 font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition-colors"
                >
                  <svg className="h-4 w-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  下载
                </button>
              </div>
            )}
          </div>
        )}

        <div className="mt-4 text-xs text-gray-500 space-y-1">
          <p>• 头像会被 Twitter 自动裁剪为圆形</p>
          <p>• 横幅在不同设备上可能会有轻微裁剪，请确保重要内容在安全区内</p>
          <p>• 图片质量已优化，可直接上传使用</p>
          {(nameAsset || bioAsset) && (
            <p>• AI生成的用户名和简介仅供参考，请根据需要调整</p>
          )}
        </div>
      </div>
    </div>
  )
}