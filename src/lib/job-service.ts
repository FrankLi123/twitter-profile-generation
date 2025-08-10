/**
 * Job 服务层
 * 处理任务的创建、执行和状态管理
 */

import { 
  Job, 
  JobStatus, 
  JobService, 
  CreateJobRequest, 
  CreateJobResponse, 
  JobResponse,
  UpdateJobRequest 
} from '@/types/job'
import { memoryJobStore } from './job-store'
import { generateTwitterProfile, generateTwitterProfileWithAssets, generateTwitterProfileWithNaming } from './generation-service'
import { assetService } from './asset-service'
import { featureFlags } from './env'
import { ff } from './feature-flags'
import logger, { createJobLogger } from './logger'
import { performanceMonitor } from './performance-monitor'
import { getQStashClient } from './qstash-client'

class JobServiceImpl implements JobService {
  
  /**
   * 创建新任务
   */
  async createJob(request: CreateJobRequest): Promise<CreateJobResponse> {
    try {
      // 验证请求参数
      if (!request.style || !request.palette) {
        return {
          success: false,
          error: {
            code: 'INVALID_REQUEST',
            message: 'Style and palette are required'
          }
        }
      }
      
      // 创建任务
      const job = await memoryJobStore.create(request)
      
      logger.info('Job created successfully', {
        type: 'job_service_create',
        job_id: job.id,
        style: request.style,
        palette: request.palette,
      })
      
      // 如果启用了 Jobs 功能，选择处理方式
      if (featureFlags.JOBS) {
        if (featureFlags.ASYNC) {
          // S5 阶段：投递到 QStash 队列
          const qstashClient = getQStashClient()
          const queueResult = await qstashClient.publish({
            job_id: job.id,
            style: request.style,
            palette: request.palette,
            with_photo: request.with_photo,
            user_prompt: request.user_prompt,
            additional_keywords: request.additional_keywords,
            retry_count: 0
          })

          if (queueResult.success) {
            // 更新任务状态为 QUEUED
            await this.updateJobStatus(job.id, JobStatus.QUEUED, {
              queued_at: Date.now()
            })

            logger.info('Job queued successfully', {
              type: 'job_queued',
              job_id: job.id,
              message_id: queueResult.message_id,
            })
          } else {
            logger.error('Failed to queue job, falling back to direct processing', {
              type: 'queue_failed',
              job_id: job.id,
              error: queueResult.error,
            })

            // 降级到直接处理
            this.processJob(job.id).catch(error => {
              logger.error('Job processing failed after queue failure', {
                type: 'job_process_error',
                job_id: job.id,
                error: error.message,
              })
            })
          }
        } else {
          // S2-S4 阶段：直接异步处理任务，不等待完成
          this.processJob(job.id).catch(error => {
            logger.error('Job processing failed', {
              type: 'job_process_error',
              job_id: job.id,
              error: error.message,
            })
          })
        }
      }
      
      return {
        success: true,
        job_id: job.id
      }
      
    } catch (error) {
      logger.error('Failed to create job', {
        type: 'job_service_create_error',
        error: error instanceof Error ? error.message : 'Unknown error',
        request: { style: request.style, palette: request.palette }
      })
      
      return {
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Failed to create job'
        }
      }
    }
  }
  
  /**
   * 获取任务信息
   */
  async getJob(id: string): Promise<JobResponse> {
    try {
      const job = await memoryJobStore.getById(id)
      
      if (!job) {
        return {
          success: false,
          error: {
            code: 'JOB_NOT_FOUND',
            message: `Job ${id} not found`
          }
        }
      }
      
      // 转换为响应格式
      const response: JobResponse = {
        success: true,
        job: {
          id: job.id,
          status: job.status,
          created_at: job.created_at,
          queued_at: job.queued_at,     // S5 阶段新增：队列投递时间
          started_at: job.started_at,
          finished_at: job.finished_at,
        }
      }
      
      // 添加结果（如果成功）
      if (job.status === JobStatus.SUCCEEDED && job.avatar_url && job.header_url) {
        response.job!.result = {
          avatar_url: job.avatar_url,
          header_url: job.header_url,
          metadata: {
            style: job.style,
            palette: job.palette,
            model_used: job.metadata?.model_used || 'unknown',
            generation_time_ms: job.metadata?.generation_time_ms || 0,
            estimated_cost_cents: job.metadata?.estimated_cost_cents || 0,
            seed: job.metadata?.seed,
            storage_provider: job.metadata?.storage_provider,
          }
        }

        // S3 阶段：如果启用了资产存储，也返回资产信息
        if (featureFlags.ASSET_STORE === 'R2') {
          try {
            const assetsResult = await assetService.getJobAssets(job.id)
            if (assetsResult.success && assetsResult.assets) {
              response.job!.result!.assets = assetsResult.assets
            }
          } catch (error) {
            logger.warn('Failed to fetch job assets', {
              job_id: job.id,
              error: error instanceof Error ? error.message : 'Unknown error',
            })
          }
        }
      }
      
      // 添加错误信息（如果失败）
      if (job.status === JobStatus.FAILED && job.error) {
        response.job!.error = {
          code: job.error.code,
          message: job.error.message,
          retryable: true, // S2 阶段默认都可重试
        }
      }
      
      return response
      
    } catch (error) {
      logger.error('Failed to get job', {
        type: 'job_service_get_error',
        job_id: id,
        error: error instanceof Error ? error.message : 'Unknown error',
      })
      
      return {
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Failed to retrieve job'
        }
      }
    }
  }
  
  /**
   * 处理任务
   */
  async processJob(id: string): Promise<void> {
    const jobLogger = createJobLogger(id)
    const startTime = Date.now()
    
    try {
      const job = await memoryJobStore.getById(id)
      if (!job) {
        throw new Error(`Job ${id} not found`)
      }
      
      // 检查任务状态
      if (job.status !== JobStatus.CREATED) {
        jobLogger.warn('Job is not in CREATED status', { 
          current_status: job.status 
        })
        return
      }
      
      jobLogger.info('Starting job processing')
      
      // 更新状态为 RUNNING
      await this.updateJobStatus(id, JobStatus.RUNNING, {
        started_at: Date.now()
      })
      
      // 调用生成服务 - S4 阶段优先使用带命名的版本
      const hasPreview = ff.hasPreview()
      const hasR2 = featureFlags.ASSET_STORE === 'R2'
      
      jobLogger.info('Selecting generation method', {
        hasPreview,
        hasR2,
        selected_method: hasPreview ? 'S4_with_naming' : hasR2 ? 'S3_with_assets' : 'S1_basic'
      })
      
      const result = hasPreview
        ? await generateTwitterProfileWithNaming({
            style: job.style as any,
            palette: job.palette as any,
            with_photo: job.with_photo,
            user_prompt: job.user_prompt,
            additional_keywords: job.additional_keywords,
            user_tier: 'free', // S4 阶段默认免费
            request_id: id,
          }, id)
        : hasR2
        ? await generateTwitterProfileWithAssets({
            style: job.style as any,
            palette: job.palette as any,
            with_photo: job.with_photo,
            user_prompt: job.user_prompt,
            additional_keywords: job.additional_keywords,
            user_tier: 'free', // 回退到 S3 版本
            request_id: id,
          }, id)
        : await generateTwitterProfile({
            style: job.style as any,
            palette: job.palette as any,
            with_photo: job.with_photo,
            user_prompt: job.user_prompt,
            additional_keywords: job.additional_keywords,
            user_tier: 'free', // 回退到 S1 版本
            request_id: id,
          })
      
      const processingTime = Date.now() - startTime
      
      if (result.success) {
        // 成功：更新任务状态和结果
        await this.updateJobStatus(id, JobStatus.SUCCEEDED, {
          finished_at: Date.now(),
          avatar_url: result.avatar_url,
          header_url: result.header_url,
          metadata: {
            model_used: result.metadata.model_used,
            generation_time_ms: result.metadata.generation_time_ms,
            estimated_cost_cents: result.metadata.estimated_cost_cents,
            seed: result.metadata.seed,
            request_id: id,
          }
        })
        
        jobLogger.info('Job processing completed successfully', {
          processing_time_ms: processingTime,
          generation_time_ms: result.metadata.generation_time_ms,
        })
        
        // 记录性能指标
        performanceMonitor.record('job_processing', processingTime, true, {
          style: job.style,
          palette: job.palette,
          generation_time_ms: result.metadata.generation_time_ms,
        })
        
      } else {
        // 失败：更新任务状态和错误信息
        await this.updateJobStatus(id, JobStatus.FAILED, {
          finished_at: Date.now(),
          error: {
            code: result.error?.code || 'UNKNOWN_ERROR',
            message: result.error?.message || 'Generation failed',
          }
        })
        
        jobLogger.error('Job processing failed', {
          processing_time_ms: processingTime,
          error_code: result.error?.code,
          error_message: result.error?.message,
        })
        
        // 记录失败的性能指标
        performanceMonitor.record('job_processing', processingTime, false, {
          style: job.style,
          palette: job.palette,
          error_code: result.error?.code,
        })
      }
      
    } catch (error) {
      const processingTime = Date.now() - startTime
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      
      jobLogger.error('Job processing error', {
        processing_time_ms: processingTime,
        error: errorMessage,
      })
      
      // 更新任务状态为失败
      await this.updateJobStatus(id, JobStatus.FAILED, {
        finished_at: Date.now(),
        error: {
          code: 'PROCESSING_ERROR',
          message: errorMessage,
        }
      })
      
      // 记录失败的性能指标
      performanceMonitor.record('job_processing', processingTime, false, {
        error: errorMessage,
      })
    }
  }
  
  /**
   * 更新任务状态
   */
  async updateJobStatus(
    id: string, 
    status: JobStatus, 
    updates: Partial<UpdateJobRequest> = {}
  ): Promise<void> {
    try {
      const updatedJob = await memoryJobStore.update(id, {
        status,
        ...updates,
      })
      
      if (!updatedJob) {
        throw new Error(`Job ${id} not found`)
      }
      
      logger.debug('Job status updated', {
        type: 'job_status_update',
        job_id: id,
        new_status: status,
        updates: Object.keys(updates),
      })
      
    } catch (error) {
      logger.error('Failed to update job status', {
        type: 'job_status_update_error',
        job_id: id,
        target_status: status,
        error: error instanceof Error ? error.message : 'Unknown error',
      })
      throw error
    }
  }
  
  /**
   * 重试任务
   */
  async retryJob(id: string): Promise<CreateJobResponse> {
    try {
      const job = await memoryJobStore.getById(id)
      
      if (!job) {
        return {
          success: false,
          error: {
            code: 'JOB_NOT_FOUND',
            message: `Job ${id} not found`
          }
        }
      }
      
      // 检查是否可以重试
      if (job.status !== JobStatus.FAILED) {
        return {
          success: false,
          error: {
            code: 'INVALID_STATUS',
            message: 'Only failed jobs can be retried'
          }
        }
      }
      
      // 创建新的重试任务
      const retryRequest: CreateJobRequest = {
        style: job.style,
        palette: job.palette,
        with_photo: job.with_photo,
        user_prompt: job.user_prompt,
        additional_keywords: job.additional_keywords,
        user_id: job.user_id,
      }
      
      logger.info('Retrying job', {
        type: 'job_retry',
        original_job_id: id,
        retry_count: (job.retry_count || 0) + 1,
      })
      
      return await this.createJob(retryRequest)
      
    } catch (error) {
      logger.error('Failed to retry job', {
        type: 'job_retry_error',
        job_id: id,
        error: error instanceof Error ? error.message : 'Unknown error',
      })
      
      return {
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Failed to retry job'
        }
      }
    }
  }
  
  /**
   * 清理旧任务
   */
  async cleanupOldJobs(): Promise<number> {
    const maxAge = 24 * 60 * 60 * 1000 // 24小时
    return await memoryJobStore.cleanup(maxAge)
  }
  
  /**
   * 获取服务统计
   */
  async getServiceStats() {
    return await memoryJobStore.getStats()
  }
}

// 导出单例实例
export const jobService = new JobServiceImpl()
export default jobService