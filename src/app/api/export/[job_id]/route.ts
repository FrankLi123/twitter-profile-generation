/**
 * /api/export/[job_id] - 导出服务 API
 * 提供分文件导出功能，生成下载链接
 */

import { NextRequest, NextResponse } from 'next/server'
import { jobService } from '@/lib/job-service'
import { assetService } from '@/lib/asset-service'
import { ff } from '@/lib/feature-flags'
import logger from '@/lib/logger'
import type { Asset } from '@/types/asset'

interface ExportRequest {
  format?: 'zip' | 'individual' // 导出格式，默认 individual
  include_metadata?: boolean // 是否包含元数据文件
  filename_prefix?: string // 文件名前缀
}

interface ExportResponse {
  success: boolean
  data?: {
    job_id: string
    export_type: string
    files: Array<{
      type: 'avatar' | 'header' | 'name' | 'bio' | 'metadata'
      filename: string
      url: string
      expires_at: number
      size_bytes?: number
      content_type?: string
    }>
    total_files: number
    expires_at: number
    created_at: number
  }
  error?: {
    code: string
    message: string
  }
}

/**
 * POST /api/export/[job_id]
 * 创建导出任务并返回下载链接
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { job_id: string } }
) {
  const startTime = Date.now()
  const { job_id } = params

  try {
    logger.info('Export request received', {
      type: 'export_request',
      job_id,
      request_id: `export_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    })

    // 解析请求体
    let exportRequest: ExportRequest = {}
    try {
      const body = await request.json()
      exportRequest = body
    } catch {
      // 忽略解析错误，使用默认值
    }

    // 设置默认值
    const {
      format = 'individual',
      include_metadata = false,
      filename_prefix = 'twitter_profile'
    } = exportRequest

    // 验证 job_id 格式
    if (!job_id || !job_id.startsWith('job_')) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'INVALID_JOB_ID',
          message: 'Invalid job ID format'
        }
      } as ExportResponse, { status: 400 })
    }

    // 获取 job 信息
    const jobResponse = await jobService.getJob(job_id)
    if (!jobResponse.success || !jobResponse.job) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'JOB_NOT_FOUND',
          message: `Job ${job_id} not found`
        }
      } as ExportResponse, { status: 404 })
    }

    const job = jobResponse.job

    // 检查 job 状态
    if (job.status !== 'SUCCEEDED') {
      return NextResponse.json({
        success: false,
        error: {
          code: 'JOB_NOT_COMPLETED',
          message: `Job ${job_id} has not completed successfully. Current status: ${job.status}`
        }
      } as ExportResponse, { status: 400 })
    }

    // 获取资产列表
    const assetsResponse = await assetService.getJobAssets(job_id)
    if (!assetsResponse.success || !assetsResponse.assets || assetsResponse.assets.length === 0) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'NO_ASSETS_FOUND',
          message: `No assets found for job ${job_id}`
        }
      } as ExportResponse, { status: 404 })
    }

    const assets = assetsResponse.assets

    // 生成导出文件列表
    const exportFiles = await generateExportFiles(
      job_id,
      assets,
      {
        format,
        include_metadata,
        filename_prefix,
        job
      }
    )

    const totalTime = Date.now() - startTime
    const expiresAt = Date.now() + (24 * 60 * 60 * 1000) // 24小时过期

    logger.info('Export completed', {
      type: 'export_completed',
      job_id,
      total_files: exportFiles.length,
      format,
      include_metadata,
      total_time_ms: totalTime
    })

    return NextResponse.json({
      success: true,
      data: {
        job_id,
        export_type: format,
        files: exportFiles,
        total_files: exportFiles.length,
        expires_at: expiresAt,
        created_at: Date.now()
      }
    } as ExportResponse)

  } catch (error) {
    const totalTime = Date.now() - startTime
    
    logger.error('Export API error', {
      type: 'export_api_error',
      job_id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      total_time_ms: totalTime
    })

    return NextResponse.json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An internal error occurred during export'
      }
    } as ExportResponse, { status: 500 })
  }
}

/**
 * GET /api/export/[job_id]
 * 获取可导出的资产信息
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { job_id: string } }
) {
  const { job_id } = params

  try {
    // 验证 job_id
    if (!job_id || !job_id.startsWith('job_')) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'INVALID_JOB_ID',
          message: 'Invalid job ID format'
        }
      }, { status: 400 })
    }

    // 获取 job 信息
    const jobResponse = await jobService.getJob(job_id)
    if (!jobResponse.success || !jobResponse.job) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'JOB_NOT_FOUND',
          message: `Job ${job_id} not found`
        }
      }, { status: 404 })
    }

    const job = jobResponse.job

    // 获取资产信息
    const assetsResponse = await assetService.getJobAssets(job_id)
    
    return NextResponse.json({
      success: true,
      data: {
        job_id,
        job_status: job.status,
        assets: assetsResponse.success && assetsResponse.assets ? assetsResponse.assets.map(asset => ({
          type: asset.type,
          url: asset.url,
          content: asset.content,
          expires_at: asset.expires_at,
          metadata: asset.metadata
        })) : [],
        export_capabilities: {
          formats: ['individual'],
          can_include_metadata: true,
          max_files: 10
        }
      }
    })

  } catch (error) {
    logger.error('Export info API error', {
      type: 'export_info_error',
      job_id,
      error: error instanceof Error ? error.message : String(error)
    })

    return NextResponse.json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Failed to get export information'
      }
    }, { status: 500 })
  }
}

/**
 * 生成导出文件列表
 */
async function generateExportFiles(
  jobId: string,
  assets: Asset[],
  options: {
    format: string
    include_metadata: boolean
    filename_prefix: string
    job: Job
  }
): Promise<Array<{
  type: 'avatar' | 'header' | 'name' | 'bio' | 'metadata'
  filename: string
  url: string
  expires_at: number
  size_bytes?: number
  content_type?: string
}>> {
  const { format, include_metadata, filename_prefix, job } = options
  const files: Array<{
    type: 'avatar' | 'header' | 'name' | 'bio' | 'metadata'
    filename: string
    url: string
    expires_at: number
    size_bytes?: number
    content_type?: string
  }> = []

  // 为每个资产生成文件条目
  for (const asset of assets) {
    const filename = generateFilename(asset, filename_prefix, job)
    
    files.push({
      type: asset.type,
      filename,
      url: asset.url,
      expires_at: asset.expires_at,
      size_bytes: asset.metadata?.size_bytes,
      content_type: getContentType(asset)
    })
  }

  // 如果需要包含元数据文件
  if (include_metadata) {
    const metadataContent = generateMetadataFile(job, assets)
    const metadataFilename = `${filename_prefix}_metadata.json`
    
    // 创建元数据 blob URL（临时实现）
    const metadataUrl = `data:application/json;base64,${Buffer.from(JSON.stringify(metadataContent, null, 2)).toString('base64')}`
    
    files.push({
      type: 'metadata',
      filename: metadataFilename,
      url: metadataUrl,
      expires_at: Date.now() + (24 * 60 * 60 * 1000),
      size_bytes: JSON.stringify(metadataContent).length,
      content_type: 'application/json'
    })
  }

  return files
}

/**
 * 生成文件名
 */
function generateFilename(asset: Asset, prefix: string, job: any): string {
  const timestamp = new Date().toISOString().split('T')[0] // YYYY-MM-DD
  const extension = getFileExtension(asset)
  
  if (asset.type === 'name' || asset.type === 'bio') {
    return `${prefix}_${asset.type}_${timestamp}.txt`
  }
  
  return `${prefix}_${asset.type}_${timestamp}${extension}`
}

/**
 * 获取文件扩展名
 */
function getFileExtension(asset: Asset): string {
  if (asset.type === 'name' || asset.type === 'bio') {
    return '.txt'
  }
  
  const contentType = asset.metadata?.content_type || 'image/png'
  switch (contentType) {
    case 'image/jpeg':
      return '.jpg'
    case 'image/webp':
      return '.webp'
    case 'image/png':
    default:
      return '.png'
  }
}

/**
 * 获取内容类型
 */
function getContentType(asset: Asset): string {
  if (asset.type === 'name' || asset.type === 'bio') {
    return 'text/plain'
  }
  
  return asset.metadata?.content_type || 'image/png'
}

/**
 * 生成元数据文件内容
 */
function generateMetadataFile(job: any, assets: Asset[]) {
  return {
    export_info: {
      job_id: job.id,
      created_at: new Date().toISOString(),
      export_type: 'twitter_profile_assets'
    },
    job_details: {
      id: job.id,
      status: job.status,
      created_at: job.created_at,
      finished_at: job.finished_at,
      generation_time_ms: job.finished_at - job.started_at,
      style: job.result?.metadata?.style,
      palette: job.result?.metadata?.palette,
      model_used: job.result?.metadata?.model_used
    },
    assets: assets.map(asset => ({
      id: asset.id,
      type: asset.type,
      content: asset.content,
      created_at: asset.created_at,
      expires_at: asset.expires_at,
      metadata: asset.metadata
    })),
    usage_notes: {
      avatar: 'Recommended size: 400x400px, round crop for Twitter profile',
      header: 'Recommended size: 1500x500px, safe area: center 1000x300px',
      name: 'Twitter username suggestion (max 20 characters)',
      bio: 'Twitter bio suggestion (max 70 characters)'
    }
  }
}