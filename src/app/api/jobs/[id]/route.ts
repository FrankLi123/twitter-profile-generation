import { NextRequest, NextResponse } from 'next/server'
import { featureFlags } from '@/lib/env'

/**
 * 任务查询端点 (占位)
 * GET /api/jobs/[id]
 * 
 * S0-S1 阶段：占位响应
 * S2+ 阶段：实际查询任务状态
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const jobId = params.id

  if (!featureFlags.JOBS) {
    return NextResponse.json({
      success: false,
      message: 'S0-S1 阶段 - 任务系统尚未启用',
      job_id: jobId,
      stage: 'S0',
    }, { status: 501 })
  }

  return NextResponse.json({
    success: false,
    message: '任务系统暂时不可用',
    job_id: jobId,
  }, { status: 503 })
}