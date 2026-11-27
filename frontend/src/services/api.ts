import axios, { AxiosError } from 'axios';
import type {
  TokenResponse,
  User,
  Class,
  ClassCreate,
  ClassMember,
  ClassSession,
  ClassSessionCreate,
  SessionMaterial,
  Question,
  QuestionListItem,
  QuestionFilter,
  PaginatedResponse,
  Subject,
  CurriculumTree,
  Rubric,
  RubricCreate,
  EssayGrading,
  EssayGradingReview,
  ExamTakingState,
  MatrixGridValidateRequest,
  MatrixGridValidateResult,
  ExamVariant,
  GenerateVariantsRequest,
  ExamAnalyticsOverview,
  ExamStudentResult,
  ExamQuestionPsychometrics,
  CompilerLanguage,
  CodeExecutionResult,
  QuestionTestSummary,
  Exam,
  QuestionUsage,
  AddToAssessmentPayload,
  AutoGeneratePayload,
} from '@/types';
import { useAuthStore } from '@/stores/auth.store';

const isBrowser = typeof window !== 'undefined';
const protocol = isBrowser && window.location.protocol === 'https:' ? 'https:' : 'http:';
const API_HOST = isBrowser ? window.location.hostname : 'localhost';
const isLocalhost = API_HOST === 'localhost' || API_HOST === '127.0.0.1';
const defaultBaseUrl = isLocalhost ? `${protocol}//${API_HOST}:8000/api/v1` : '/api/v1';
export const BASE_URL = import.meta.env.VITE_API_URL || defaultBaseUrl;

export function getBackendOrigin(): string {
  try {
    if (isBrowser && (BASE_URL.startsWith('/') || !BASE_URL.startsWith('http'))) {
      return window.location.origin;
    }
    return new URL(BASE_URL).origin;
  } catch {
    return isBrowser ? window.location.origin : `${protocol}//${API_HOST}:8000`;
  }
}

export function getAttachmentUrl(url?: string): string {
  if (!url) return '';
  const backendOrigin = getBackendOrigin();
  let normalized = url.trim().replace(/\\/g, '/');

  // Route /uploads/ through /api/v1/uploads/ to ensure reverse proxies (Nginx) forward requests to backend
  if (normalized.startsWith('/uploads/')) {
    normalized = `/api/v1${normalized}`;
  } else if (normalized.startsWith('uploads/')) {
    normalized = `/api/v1/${normalized}`;
  } else if (normalized.includes('/uploads/') && !normalized.includes('/api/v1/uploads/')) {
    normalized = normalized.replace('/uploads/', '/api/v1/uploads/');
  }

  if (normalized.startsWith('http://') || normalized.startsWith('https://')) {
    return normalized;
  }
  return `${backendOrigin}${normalized.startsWith('/') ? '' : '/'}${normalized}`;
}

export const apiClient = axios.create({
  baseURL: BASE_URL,
  timeout: 60000,
  headers: { 'Content-Type': 'application/json' },
});

// ── Request interceptor: attach JWT ──────────────────────────────────────────
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// ── Response interceptor: handle 401 with silent token refresh ───────────────
let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value?: unknown) => void;
  reject: (reason?: any) => void;
}> = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

apiClient.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const originalRequest = error.config as any;

    // Check if error is 401 and request has not already been retried
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/login') &&
      !originalRequest.url?.includes('/auth/refresh') &&
      !originalRequest.url?.includes('/auth/register')
    ) {
      const refreshToken = localStorage.getItem('refresh_token');

      if (!refreshToken) {
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        useAuthStore.getState().logout();
        if (window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
        return Promise.reject(error);
      }

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return apiClient(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        // Direct axios call without interceptors to prevent infinite loop
        const res = await axios.post<TokenResponse>(
          `${BASE_URL}/auth/refresh`,
          { refresh_token: refreshToken },
          { headers: { 'Content-Type': 'application/json' }, timeout: 15000 }
        );

        const newAccessToken = res.data.access_token;
        const newRefreshToken = res.data.refresh_token || refreshToken;
        const user = res.data.user || useAuthStore.getState().user;

        localStorage.setItem('access_token', newAccessToken);
        localStorage.setItem('refresh_token', newRefreshToken);

        if (user) {
          useAuthStore.getState().setAuth(user, newAccessToken, newRefreshToken);
        }

        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        processQueue(null, newAccessToken);
        return apiClient(originalRequest);
      } catch (refreshErr) {
        processQueue(refreshErr, null);
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        useAuthStore.getState().logout();
        if (window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
        return Promise.reject(refreshErr);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

// ─── Auth API ─────────────────────────────────────────────────────────────────
export const authApi = {
  login: (email: string, password: string) =>
    apiClient.post<TokenResponse>('/auth/login', { email, password }),

  loginGoogle: (tokenOrCredential: string) =>
    apiClient.post<TokenResponse>('/auth/google', {
      id_token: tokenOrCredential,
      credential: tokenOrCredential,
      token: tokenOrCredential,
    }),

  register: (data: { email: string; full_name: string; password: string; role?: string }) =>
    apiClient.post<User>('/auth/register', data),

  me: () => apiClient.get<User>('/auth/me'),

  updateMe: (data: {
    full_name?: string;
    avatar_url?: string;
    current_password?: string;
    new_password?: string;
  }) => apiClient.patch<User>('/auth/me', data),

  refresh: (refresh_token: string) =>
    apiClient.post<TokenResponse>('/auth/refresh', { refresh_token }),
};


// ─── Classes API ──────────────────────────────────────────────────────────────
export const classApi = {
  list: (params: {
    view?: 'mine' | 'joined';
    page?: number;
    page_size?: number;
    subject_id?: string;
    status?: string;
    search?: string;
  } = {}) => apiClient.get<PaginatedResponse<Class>>('/classes', { params }),

  get: (id: string) => apiClient.get<Class>(`/classes/${id}`),

  create: (data: ClassCreate) => apiClient.post<Class>('/classes', data),

  update: (id: string, data: Partial<ClassCreate & { status: string }>) =>
    apiClient.patch<Class>(`/classes/${id}`, data),

  join: (code: string) => apiClient.post<{ message: string; class_id: string }>('/classes/join', { code }),

  members: (id: string) => apiClient.get<ClassMember[]>(`/classes/${id}/members`),

  updateMember: (classId: string, userId: string, status: string) =>
    apiClient.patch(`/classes/${classId}/members/${userId}`, { status }),

  addMember: (classId: string, email: string) =>
    apiClient.post(`/classes/${classId}/members`, { email }),

  removeMember: (classId: string, userId: string) =>
    apiClient.delete(`/classes/${classId}/members/${userId}`),

  delete: (id: string) => apiClient.delete(`/classes/${id}`),
};

// ─── Class Sessions & Materials API ───────────────────────────────────────────
export const sessionApi = {
  list: (classId: string) => apiClient.get<ClassSession[]>(`/classes/${classId}/sessions`),

  create: (classId: string, data: ClassSessionCreate) =>
    apiClient.post<ClassSession>(`/classes/${classId}/sessions`, data),

  get: (sessionId: string) => apiClient.get<ClassSession>(`/sessions/${sessionId}`),

  update: (sessionId: string, data: Partial<ClassSessionCreate>) =>
    apiClient.patch<ClassSession>(`/sessions/${sessionId}`, data),

  delete: (sessionId: string) => apiClient.delete(`/sessions/${sessionId}`),

  reorder: (classId: string, sessionIds: string[]) =>
    apiClient.post<{ message: string }>(`/classes/${classId}/sessions/reorder`, { session_ids: sessionIds }),

  uploadMaterial: (sessionId: string, formData: FormData) =>
    apiClient.post<SessionMaterial>(`/sessions/${sessionId}/materials`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),

  addMaterialsFromLibrary: (sessionId: string, documentIds: string[], isPublic = true) =>
    apiClient.post<SessionMaterial[]>(`/sessions/${sessionId}/materials/from-library`, {
      document_ids: documentIds,
      is_public: isPublic,
    }),

  deleteMaterial: (materialId: string) => apiClient.delete(`/materials/${materialId}`),

  toggleMaterialVisibility: (materialId: string, isPublic: boolean) =>
    apiClient.patch<SessionMaterial>(`/materials/${materialId}/visibility?is_public=${isPublic}`),

  downloadMaterial: async (materialId: string, filename?: string) => {
    const res = await apiClient.get(`/materials/${materialId}/download`, {
      responseType: 'blob',
    });
    const contentType = (res.headers['content-type'] as string) || 'application/octet-stream';
    const blob = new Blob([res.data], { type: contentType });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename || 'tai-lieu');
    document.body.appendChild(link);
    link.click();
    link.parentNode?.removeChild(link);
    setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  },

  getMaterialDownloadUrl: (materialId: string, inline = false) => {
    const token = localStorage.getItem('access_token');
    const base = `${getBackendOrigin()}/api/v1/materials/${materialId}/download`;
    const params = new URLSearchParams();
    if (token) params.set('token', token);
    if (inline) params.set('inline', 'true');
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  },
};

// ─── Attendance API ──────────────────────────────────────────────────────────
export const attendanceApi = {
  list: (sessionId: string) =>
    apiClient.get<any[]>(`/sessions/${sessionId}/attendance`),

  save: (sessionId: string, records: { student_id: string; status: string; note?: string }[]) =>
    apiClient.post<any[]>(`/sessions/${sessionId}/attendance`, { records }),
};

// ─── Questions API ────────────────────────────────────────────────────────────
export const questionApi = {
  list: (filters: QuestionFilter) =>
    apiClient.get<PaginatedResponse<QuestionListItem>>('/questions', { params: filters }),

  get: (id: string) => apiClient.get<Question>(`/questions/${id}`),

  create: (data: object) => apiClient.post<Question>('/questions', data),

  createBatch: (data: { chapter_id?: string; topic_id?: string; questions: any[] }) =>
    apiClient.post<{ total_created: number; created_ids: string[]; message: string }>('/questions/batch', data),

  parseFile: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post<{ raw_text: string; questions: any[]; total: number }>('/questions/parse-file', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },

  update: (id: string, data: object) => apiClient.patch<Question>(`/questions/${id}`, data),

  delete: (id: string) => apiClient.delete(`/questions/${id}`),

  bulkAction: (question_ids: string[], action: string, payload: object = {}) =>
    apiClient.post('/questions/bulk-action', { question_ids, action, payload }),

  versions: (id: string) => apiClient.get(`/questions/${id}/versions`),

  getUsage: (id: string) => apiClient.get<QuestionUsage>(`/questions/${id}/usage`),

  addToAssessment: (data: AddToAssessmentPayload) =>
    apiClient.post<{ id: string; name: string; type: string; message: string }>('/questions/add-to-assessment', data),

  autoGenerate: (data: AutoGeneratePayload) =>
    apiClient.post<{ id: string; name: string; type: string; message: string }>('/questions/auto-generate', data),
};

// ─── Curriculum / Domains & Interactive Tree API ──────────────────────────────
export const domainApi = {
  list: () => apiClient.get('/curriculum/domains'),

  createDomain: (data: { name: string; description?: string }) =>
    apiClient.post('/curriculum/domains', data),

  updateDomain: (id: string, data: { name: string; description?: string }) =>
    apiClient.put(`/curriculum/domains/${id}`, data),

  deleteDomain: (id: string) => apiClient.delete(`/curriculum/domains/${id}`),

  createTopic: (domainId: string, data: { name: string }) =>
    apiClient.post(`/curriculum/domains/${domainId}/topics`, data),

  updateTopic: (id: string, data: { name: string }) =>
    apiClient.put(`/curriculum/topics/${id}`, data),

  deleteTopic: (id: string) => apiClient.delete(`/curriculum/topics/${id}`),

  seedDefault: () => apiClient.post('/curriculum/seed-default'),
};

export const curriculumApi = {
  subjects: () => apiClient.get<Subject[]>('/curriculum/subjects'),

  tree: (subjectId: string) =>
    apiClient.get<CurriculumTree>(`/curriculum/subjects/${subjectId}/tree`),

  getTreeWithCounts: (subjectId: string) =>
    apiClient.get<any>(`/curriculum/tree?subject_id=${subjectId}`),

  createNode: (data: { type: 'subject' | 'chapter' | 'topic' | 'lesson'; name: string; parent_id?: string; subject_id?: string; order_index?: number }) =>
    apiClient.post<any>('/curriculum/nodes', data),

  updateNode: (nodeId: string, data: { type: 'subject' | 'chapter' | 'topic' | 'lesson'; name: string; order_index?: number }) =>
    apiClient.patch<any>(`/curriculum/nodes/${nodeId}`, data),

  deleteNode: (type: 'subject' | 'chapter' | 'topic' | 'lesson', nodeId: string) =>
    apiClient.delete<any>(`/curriculum/nodes/${type}/${nodeId}`),

};

// ─── Rubrics & AI Essay Grading API ───────────────────────────────────────────
export const rubricApi = {
  list: (params?: { subject_id?: string }) =>
    apiClient.get<Rubric[]>('/rubrics', { params }),

  get: (id: string) => apiClient.get<Rubric>(`/rubrics/${id}`),

  create: (data: RubricCreate) => apiClient.post<Rubric>('/rubrics', data),

  update: (id: string, data: Partial<RubricCreate>) => apiClient.patch<Rubric>(`/rubrics/${id}`, data),

  delete: (id: string) => apiClient.delete(`/rubrics/${id}`),

  applyQuestions: (rubricId: string, questionIds: string[]) =>
    apiClient.post<{ applied_count: number; rubric_id: string; rubric_name: string; message: string }>(
      `/rubrics/${rubricId}/apply-questions`,
      { question_ids: questionIds }
    ),

  getAppliedQuestions: (rubricId: string) =>
    apiClient.get<string[]>(`/rubrics/${rubricId}/applied-questions`),

  gradeEssay: (responseId: string, rubricId?: string) =>
    apiClient.post<EssayGrading>(`/essay-grading/${responseId}/grade`, { rubric_id: rubricId }),

  autoGradeEssay: (data: { response_id: string; rubric_id?: string }) =>
    apiClient.post<EssayGrading>('/ai/essay-grade', data),

  manualGradeEssay: (data: {
    response_id: string;
    score: number;
    feedback?: string;
    criteria_breakdown?: any[];
  }) => apiClient.post<EssayGrading>('/rubrics/essay-grading/manual', data),

  getEssayGrading: (responseId: string) =>
    apiClient.get<EssayGrading>(`/essay-grading/${responseId}`),

  reviewEssay: (gradingId: string, data: { new_score: number; comment?: string; action?: 'override' | 'confirm' }) =>
    apiClient.post<EssayGradingReview>(`/essay-grading/${gradingId}/review`, data),

  reviewEssayGrading: (
    responseId: string,
    data: { final_score: number; final_feedback?: string }
  ) =>
    apiClient.post<EssayGrading>(`/essay-grading/${responseId}/review`, data),
};

// ─── Exam Matrix API ─────────────────────────────────────────────────────────
export const examMatrixApi = {
  list: (params?: { subject_id?: string; class_id?: string }) =>
    apiClient.get('/exam-matrices', { params }),

  get: (id: string) => apiClient.get(`/exam-matrices/${id}`),

  create: (data: any) => apiClient.post('/exam-matrices', data),

  delete: (id: string) => apiClient.delete(`/exam-matrices/${id}`),

  autoSelect: (id: string) => apiClient.post(`/exam-matrices/${id}/auto-select`),

  generateExam: (id: string, data: { name: string; class_id?: string }) =>
    apiClient.post(`/exam-matrices/${id}/generate-exam`, data),

  validateGrid: (data: MatrixGridValidateRequest) =>
    apiClient.post<MatrixGridValidateResult>('/exam-matrices/validate', data),
};

// ─── Exam API ────────────────────────────────────────────────────────────────
export const examApi = {
  list: (params?: { class_id?: string; domain_id?: string }) => apiClient.get('/exams', { params }),

  get: (id: string) => apiClient.get(`/exams/${id}`),

  create: (data: any) => apiClient.post('/exams', data),

  update: (id: string, data: Partial<Exam>) => apiClient.patch<Exam>(`/exams/${id}`, data),

  updateDomain: (id: string, domainId: string | null) => apiClient.patch<Exam>(`/exams/${id}`, { domain_id: domainId }),

  createFromQuestions: (data: {
    name: string;
    question_ids: string[];
    class_id?: string;
    domain_id?: string;
    duration_minutes?: number;
    points_per_question?: number;
    shuffle_questions?: boolean;
    shuffle_options?: boolean;
    ai_grading?: boolean;
    random_count?: number;
    is_random_per_student?: boolean;
    questions_per_instance?: number;
    anti_collision_enabled?: boolean;
    max_question_overlap?: number;
  }) => apiClient.post('/exams/from-questions', data),

  delete: (id: string) => apiClient.delete(`/exams/${id}`),

  generateVariants: (examId: string, data: GenerateVariantsRequest) =>
    apiClient.post<ExamVariant[]>(`/exams/${examId}/variants`, data),

  getVariants: (examId: string) =>
    apiClient.get<ExamVariant[]>(`/exams/${examId}/variants`),

  getInstances: (examId: string) =>
    apiClient.get<any[]>(`/exams/${examId}/instances`),

  simulateInstances: (examId: string, data: { num_students?: number; sample_size?: number; max_overlap?: number }) =>
    apiClient.post<any>(`/exams/${examId}/simulate-instances`, data),

  addQuestions: (examId: string, questionIds: string[]) =>
    apiClient.post<Exam>(`/exams/${examId}/questions`, { question_ids: questionIds }),
};

// ─── Exercise Bank API (Kho Bài Tập) ──────────────────────────────────────────
export const exerciseApi = {
  list: (params?: { class_id?: string; domain_id?: string } | string) => {
    const p = typeof params === 'string' ? { class_id: params } : params;
    return apiClient.get<Exam[]>('/exercises', { params: p });
  },

  get: (id: string) => apiClient.get<Exam>(`/exercises/${id}`),

  create: (data: {
    name: string;
    question_ids: string[];
    class_id?: string;
    domain_id?: string;
    duration_minutes?: number;
    practice_mode?: string;
    allow_retry?: boolean;
    show_hints?: boolean;
    points_per_question?: number;
    ai_grading?: boolean;
    random_count?: number;
  }) => apiClient.post<Exam>('/exercises', data),

  update: (id: string, data: Partial<Exam>) =>
    apiClient.patch<Exam>(`/exercises/${id}`, data),

  updateDomain: (id: string, domainId: string | null) =>
    apiClient.patch<Exam>(`/exercises/${id}`, { domain_id: domainId }),

  delete: (id: string) => apiClient.delete(`/exercises/${id}`),

  addQuestions: (exerciseId: string, questionIds: string[]) =>
    apiClient.post<Exam>(`/exercises/${exerciseId}/questions`, { question_ids: questionIds }),

  removeQuestion: (exerciseId: string, questionId: string) =>
    apiClient.delete(`/exercises/${exerciseId}/questions/${questionId}`),

  addQuestionsToBank: (questionIds: string[]) =>
    apiClient.post<{ message: string; count: number }>('/exercises/bank/questions', { question_ids: questionIds }),

  removeQuestionFromBank: (questionId: string) =>
    apiClient.delete<{ message: string }>(`/exercises/bank/questions/${questionId}`),

  removeMultipleFromBank: (questionIds: string[]) =>
    apiClient.post<{ message: string; count: number }>('/exercises/bank/questions/remove', { question_ids: questionIds }),
};

// ─── Exam Analytics API ───────────────────────────────────────────────────────
export const examAnalyticsApi = {
  getOverview: (examId: string) =>
    apiClient.get<ExamAnalyticsOverview>(`/analytics/exams/${examId}/overview`),

  getStudents: (examId: string) =>
    apiClient.get<ExamStudentResult[]>(`/analytics/exams/${examId}/students`),

  getQuestions: (examId: string) =>
    apiClient.get<ExamQuestionPsychometrics[]>(`/analytics/exams/${examId}/questions`),
};


// ─── Assignment API ──────────────────────────────────────────────────────────
export const assignmentApi = {
  list: (params?: { class_id?: string; session_id?: string; role?: string }) => apiClient.get('/assignments', { params }),

  get: (id: string) => apiClient.get(`/assignments/${id}`),

  create: (data: any) => apiClient.post('/assignments', data),

  update: (id: string, data: any) => apiClient.patch(`/assignments/${id}`, data),

  delete: (id: string) => apiClient.delete(`/assignments/${id}`),

  submissions: (id: string) => apiClient.get(`/assignments/${id}/submissions`),

  getInstances: (assignmentId: string) =>
    apiClient.get<any[]>(`/assignments/${assignmentId}/instances`),

  preGenerateInstances: (assignmentId: string) =>
    apiClient.post<{ message: string; generated_count: number; total_students: number; errors: string[] }>(
      `/assignments/${assignmentId}/pre-generate-instances`
    ),

  start: (assignmentId: string) => apiClient.post(`/assignments/${assignmentId}/start`),

  retry: (assignmentId: string) => apiClient.post(`/assignments/${assignmentId}/retry`),

  getState: (attemptId: string) => apiClient.get<ExamTakingState>(`/attempts/${attemptId}/state`),

  saveResponse: (attemptId: string, data: { question_id: string; selected_option_id?: string; text_response?: string; code_response?: string }) =>
    apiClient.post(`/attempts/${attemptId}/responses`, data),

  submit: (attemptId: string) => apiClient.post(`/attempts/${attemptId}/submit`),

  result: (attemptId: string) => apiClient.get(`/attempts/${attemptId}/result`),

  uploadAttachment: (attemptId: string, questionId: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post<{ file_url: string; file_name: string; file_size: number; file_type: string }>(
      `/attempts/${attemptId}/questions/${questionId}/upload`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
  },

  deleteAttachment: (attemptId: string, fileUrl: string) =>
    apiClient.delete(`/attempts/${attemptId}/attachments`, { params: { file_url: fileUrl } }),

  history: () => apiClient.get('/student/history'),
};

// ─── Online Compiler API (Judge0 / compiler.edusoft.vn) ─────────────────────
export const compilerApi = {
  getLanguages: () =>
    apiClient.get<CompilerLanguage[]>('/compiler/languages'),

  runCode: (data: { source_code: string; language: string; stdin?: string; expected_output?: string }) =>
    apiClient.post<CodeExecutionResult>('/compiler/run', data),

  testQuestion: (data: { question_id: string; source_code: string; language: string }) =>
    apiClient.post<QuestionTestSummary>('/compiler/test-question', data),
};

// ─── Analytics & Psychometrics API ───────────────────────────────────────────
export const analyticsApi = {
  overview: () => apiClient.get('/analytics/overview'),
  psychometrics: (questionId: string) => apiClient.get(`/analytics/questions/${questionId}/psychometrics`),
  calibrate: () => apiClient.post('/analytics/calibrate'),
};

// ─── AI Settings API ─────────────────────────────────────────────────────────
export const aiApi = {
  getConfig: () => apiClient.get('/ai/config'),
  updateConfig: (data: { provider: string; api_key?: string; model?: string; ollama_base_url?: string }) =>
    apiClient.post('/ai/config', data),
  healthCheck: () => apiClient.post('/ai/health'),
  getRules: () => apiClient.get<{ content: string }>('/ai/rules'),
  updateRules: (content: string) => apiClient.put<{ message: string; content: string }>('/ai/rules', { content }),
  resetRules: () => apiClient.post<{ message: string; content: string }>('/ai/rules/reset'),
  improveQuestion: (data: {
    original_stem: string;
    original_options?: any[];
    original_rationale?: string;
    original_bloom_level?: string;
    original_difficulty?: string;
    question_type: string;
    improvement_prompt: string;
    rules?: string;
  }) => apiClient.post('/ai/questions/improve', data),
};

// ─── Document Library API ─────────────────────────────────────────────────────
export const documentApi = {
  list: (params?: { topic_tag?: string; search?: string }) =>
    apiClient.get('/documents', { params }),

  upload: (formData: FormData) =>
    apiClient.post('/documents/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),

  get: (id: string) => apiClient.get(`/documents/${id}`),

  delete: (id: string) => apiClient.delete(`/documents/${id}`),

  topics: () => apiClient.get('/documents/topics'),

  generateQuestions: (data: {
    document_ids: string[];
    question_type?: string;
    bloom_level?: string;
    expected_difficulty?: string;
    num_questions?: number;
    extra_prompt?: string;
    topic_id?: string;
    chapter_id?: string;
    auto_save?: boolean;
  }) => apiClient.post('/ai/pipeline/from-document', data),
};


// ─── Error helper ─────────────────────────────────────────────────────────────
export function getErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    if (error.code === 'ERR_NETWORK' || error.message === 'Network Error') {
      return 'Không thể kết nối đến máy chủ Backend. Vui lòng kiểm tra lại kết nối mạng hoặc thử lại sau vài giây!';
    }
    const detail = error.response?.data?.detail;
    if (typeof detail === 'string') {
      return detail;
    }
    if (Array.isArray(detail)) {
      return detail
        .map((item: any) => {
          if (typeof item === 'string') return item;
          if (item?.msg) {
            const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : '';
            return field && field !== 'body' ? `${field}: ${item.msg}` : item.msg;
          }
          return JSON.stringify(item);
        })
        .join(', ');
    }
    if (detail && typeof detail === 'object') {
      return (detail as any).msg || (detail as any).message || JSON.stringify(detail);
    }
    return error.message ?? 'Đã xảy ra lỗi';
  }
  if (error instanceof Error) return error.message;
  return 'Đã xảy ra lỗi không xác định';
}
