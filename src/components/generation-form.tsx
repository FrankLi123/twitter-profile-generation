'use client'

import { useState, useEffect } from 'react'
import type { StyleOption, PaletteOption, GenerationRequest, GenerationResult, GenerationService } from '@/types/generation'

interface GenerationFormProps {
  onGenerate: (request: GenerationRequest) => Promise<void>
  isGenerating: boolean
  result: GenerationResult | null
  error: string | null
}

export default function GenerationForm({ onGenerate, isGenerating, result, error }: GenerationFormProps) {
  const [serviceInfo, setServiceInfo] = useState<GenerationService | null>(null)
  const [formData, setFormData] = useState({
    style: '',
    palette: '',
    with_photo: false,
    user_prompt: '',
    additional_keywords: [] as string[]
  })
  
  const [customKeywords, setCustomKeywords] = useState('')

  // 获取服务信息
  useEffect(() => {
    const fetchServiceInfo = async () => {
      try {
        const response = await fetch('/api/generate')
        if (response.ok) {
          const data = await response.json()
          setServiceInfo(data)
          
          // 设置默认值
          if (data.available_options.styles.length > 0 && !formData.style) {
            setFormData(prev => ({ ...prev, style: data.available_options.styles[0].slug }))
          }
          if (data.available_options.palettes.length > 0 && !formData.palette) {
            setFormData(prev => ({ ...prev, palette: data.available_options.palettes[0].slug }))
          }
        }
      } catch (err) {
        console.error('Failed to fetch service info:', err)
      }
    }
    
    fetchServiceInfo()
  }, [formData.style, formData.palette])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    
    if (!formData.style || !formData.palette) {
      return
    }

    // 解析自定义关键词
    const keywords = customKeywords
      .split(',')
      .map(k => k.trim())
      .filter(k => k.length > 0)

    const request: GenerationRequest = {
      ...formData,
      additional_keywords: keywords.length > 0 ? keywords : undefined,
      user_prompt: formData.user_prompt?.trim() || undefined,
    }

    await onGenerate(request)
  }

  if (!serviceInfo) {
    return (
      <div className="flex items-center justify-center p-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
        <span className="ml-2">加载中...</span>
      </div>
    )
  }

  const isServiceHealthy = serviceInfo.service_status === 'healthy' || serviceInfo.service_status === 'degraded'

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      {/* 服务状态提示 */}
      <div className={`p-4 rounded-lg border ${
        serviceInfo.service_status === 'healthy' ? 'bg-green-50 border-green-200 text-green-800' :
        serviceInfo.service_status === 'degraded' ? 'bg-yellow-50 border-yellow-200 text-yellow-800' :
        'bg-red-50 border-red-200 text-red-800'
      }`}>
        <div className="flex items-center">
          <span className="text-sm font-medium">服务状态: {serviceInfo.message}</span>
          {serviceInfo.checks.fake_provider && (
            <span className="ml-2 text-xs bg-blue-100 text-blue-800 px-2 py-1 rounded">演示模式</span>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* 风格选择 */}
        <div className="space-y-3">
          <label className="block text-sm font-medium text-gray-700">
            选择风格 *
          </label>
          <div className="grid grid-cols-1 gap-3">
            {serviceInfo.available_options.styles.map((style: StyleOption) => (
              <label
                key={style.slug}
                className={`relative flex cursor-pointer rounded-lg border p-4 focus:outline-none ${
                  formData.style === style.slug
                    ? 'border-blue-600 ring-2 ring-blue-600 bg-blue-50'
                    : 'border-gray-300 hover:border-gray-400'
                }`}
              >
                <input
                  type="radio"
                  name="style"
                  value={style.slug}
                  checked={formData.style === style.slug}
                  onChange={(e) => setFormData(prev => ({ ...prev, style: e.target.value }))}
                  className="sr-only"
                />
                <div className="flex flex-1">
                  <div className="flex flex-col">
                    <span className="block text-sm font-medium text-gray-900">
                      {style.name}
                    </span>
                    <span className="block text-sm text-gray-500">
                      {style.description}
                    </span>
                  </div>
                </div>
              </label>
            ))}
          </div>
        </div>

        {/* 调色板选择 */}
        <div className="space-y-3">
          <label className="block text-sm font-medium text-gray-700">
            选择调色板 *
          </label>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {serviceInfo.available_options.palettes.map((palette: PaletteOption) => (
              <label
                key={palette.slug}
                className={`relative flex cursor-pointer rounded-lg border p-3 focus:outline-none ${
                  formData.palette === palette.slug
                    ? 'border-blue-600 ring-2 ring-blue-600 bg-blue-50'
                    : 'border-gray-300 hover:border-gray-400'
                }`}
              >
                <input
                  type="radio"
                  name="palette"
                  value={palette.slug}
                  checked={formData.palette === palette.slug}
                  onChange={(e) => setFormData(prev => ({ ...prev, palette: e.target.value }))}
                  className="sr-only"
                />
                <div className="flex flex-1 flex-col">
                  <div className="flex items-center space-x-2 mb-2">
                    {palette.colors.map((color, index) => (
                      <div
                        key={index}
                        className="w-4 h-4 rounded-full border border-gray-300"
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                  <span className="block text-sm font-medium text-gray-900">
                    {palette.name}
                  </span>
                  <span className="block text-xs text-gray-500">
                    {palette.description}
                  </span>
                </div>
              </label>
            ))}
          </div>
        </div>

        {/* 人像开关 */}
        <div className="flex items-center">
          <input
            id="with_photo"
            type="checkbox"
            checked={formData.with_photo}
            onChange={(e) => setFormData(prev => ({ ...prev, with_photo: e.target.checked }))}
            className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
          />
          <label htmlFor="with_photo" className="ml-2 block text-sm text-gray-900">
            包含人像头像（否则生成抽象/图形风格）
          </label>
        </div>

        {/* 自定义提示词 */}
        <div className="space-y-2">
          <label htmlFor="user_prompt" className="block text-sm font-medium text-gray-700">
            自定义描述（可选）
          </label>
          <textarea
            id="user_prompt"
            rows={3}
            value={formData.user_prompt}
            onChange={(e) => setFormData(prev => ({ ...prev, user_prompt: e.target.value }))}
            className="block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500"
            placeholder="描述你想要的风格特征..."
            maxLength={200}
          />
          <p className="text-xs text-gray-500">
            {formData.user_prompt.length}/200 字符
          </p>
        </div>

        {/* 额外关键词 */}
        <div className="space-y-2">
          <label htmlFor="keywords" className="block text-sm font-medium text-gray-700">
            额外关键词（可选）
          </label>
          <input
            id="keywords"
            type="text"
            value={customKeywords}
            onChange={(e) => setCustomKeywords(e.target.value)}
            className="block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500"
            placeholder="科技感, 未来, 炫酷（用逗号分隔）"
          />
          <p className="text-xs text-gray-500">
            用逗号分隔多个关键词
          </p>
        </div>

        {/* 错误提示 */}
        {error && (
          <div className="p-4 rounded-md bg-red-50 border border-red-200">
            <p className="text-sm text-red-800">{error}</p>
          </div>
        )}

        {/* 提交按钮 */}
        <button
          type="submit"
          disabled={!isServiceHealthy || isGenerating || !formData.style || !formData.palette}
          className={`w-full flex justify-center py-3 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white ${
            !isServiceHealthy || isGenerating || !formData.style || !formData.palette
              ? 'bg-gray-400 cursor-not-allowed'
              : 'bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500'
          } transition-colors`}
        >
          {isGenerating ? (
            <>
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
              生成中...
            </>
          ) : (
            '生成 Twitter 形象包'
          )}
        </button>

        {isGenerating && (
          <p className="text-sm text-gray-600 text-center">
            预计需要 5-15 秒，请耐心等待...
          </p>
        )}
      </form>
    </div>
  )
}