import { NextRequest, NextResponse } from 'next/server'
import { featureFlags } from '@/lib/env'

/**
 * 生成请求端点 (占位)
 * POST /api/generate
 * 
 * S0 阶段：仅返回占位响应
 * S1+ 阶段：实际调用 Fal.ai 或其他生成服务
 */
export async function POST(request: NextRequest) {
  if (featureFlags.FAKE_PROVIDER) {
    return NextResponse.json({
      success: false,
      message: 'S0 阶段 - 生成功能尚未实现',
      stage: 'S0',
      next_stages: ['S1: 单图直连 Fal', 'S2: 引入 Job 系统']
    }, { status: 501 })
  }

  return NextResponse.json({
    success: false,
    message: '生成功能暂时不可用',
  }, { status: 503 })
}