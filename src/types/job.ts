/**
 * Job 系统类型定义
 * S2 阶段：内存存储的任务状态管理
 * S3 阶段：支持资产存储
 */

import { type Asset } from './asset'

// Job 状态枚举
export enum JobStatus {
  CREATED = 'CREATED',
  QUEUED = 'QUEUED',    // S5 阶段新增：已投递到队列
  RUNNING = 'RUNNING', 
  SUCCEEDED = 'SUCCEEDED',
  FAILED = 'FAILED'
}

// Job 基础信息
export interface Job {
  id: string
  status: JobStatus
  user_id?: string // S2 阶段可选，S6 阶段必需
  style: string
  palette: string
  with_photo: boolean
  user_prompt?: string
  additional_keywords?: string[]
  
  // 时间戳
  created_at: number
  queued_at?: number    // S5 阶段新增：队列投递时间
  started_at?: number
  finished_at?: number
  
  // 结果数据
  avatar_url?: string
  header_url?: string
  
  // 元数据
  metadata?: {
    model_used?: string
    generation_time_ms?: number
    estimated_cost_cents?: number
    seed?: number
    request_id?: string
    storage_provider?: string // S3 阶段新增：存储提供商
  }
  
  // 错误信息
  error?: {
    code: string
    message: string
    details?: any
  }
  
  // 重试计数
  retry_count?: number
}

// Job 创建请求
export interface CreateJobRequest {
  style: string
  palette: string
  with_photo?: boolean
  user_prompt?: string
  additional_keywords?: string[]
  user_id?: string
}

// Job 创建响应
export interface CreateJobResponse {
  success: boolean
  job_id?: string
  error?: {
    code: string
    message: string
  }
}

// Job 查询响应
export interface JobResponse {
  success: boolean
  job?: {
    id: string
    status: JobStatus
    created_at: number
    queued_at?: number    // S5 阶段新增：队列投递时间
    started_at?: number
    finished_at?: number
    progress?: number // 0-100，S2 阶段暂时不使用
    
    // 结果（仅在 SUCCEEDED 状态下有值）
    result?: {
      avatar_url: string
      header_url: string
      assets?: Asset[] // S3 阶段新增：资产列表
      metadata: {
        style: string
        palette: string
        model_used: string
        generation_time_ms: number
        estimated_cost_cents: number
        seed?: number
        storage_provider?: string // S3 阶段新增：存储提供商
      }
    }
    
    // 错误信息（仅在 FAILED 状态下有值）
    error?: {
      code: string
      message: string
      retryable: boolean
    }
  }
  error?: {
    code: string
    message: string
  }
}

// Job 更新请求
export interface UpdateJobRequest {
  status?: JobStatus
  queued_at?: number    // S5 阶段新增：队列投递时间
  started_at?: number
  finished_at?: number
  avatar_url?: string
  header_url?: string
  metadata?: Job['metadata']
  error?: Job['error']
  retry_count?: number
}

// Job 状态统计
export interface JobStats {
  total: number
  by_status: Record<JobStatus, number>
  recent_24h: number
  average_duration_ms: number
  success_rate: number
}

// Job 查询选项
export interface JobQueryOptions {
  user_id?: string
  status?: JobStatus
  created_after?: number
  limit?: number
  offset?: number
}

// Job 存储接口
export interface JobStore {
  // 基本 CRUD 操作
  create(request: CreateJobRequest): Promise<Job>
  getById(id: string): Promise<Job | null>
  update(id: string, updates: UpdateJobRequest): Promise<Job | null>
  delete(id: string): Promise<boolean>
  
  // 查询操作
  list(options?: JobQueryOptions): Promise<Job[]>
  getStats(timeWindowMs?: number): Promise<JobStats>
  
  // 清理操作
  cleanup(olderThanMs: number): Promise<number>
  clear(): Promise<void>
}

// Job 服务接口
export interface JobService {
  // 创建和管理任务
  createJob(request: CreateJobRequest): Promise<CreateJobResponse>
  getJob(id: string): Promise<JobResponse>
  
  // 执行任务
  processJob(id: string): Promise<void>
  
  // 状态管理
  updateJobStatus(id: string, status: JobStatus, updates?: Partial<UpdateJobRequest>): Promise<void>
  retryJob(id: string): Promise<CreateJobResponse>
  
  // 清理和维护
  cleanupOldJobs(): Promise<number>
  getServiceStats(): Promise<JobStats>
}