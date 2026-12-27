/**
 * API Service for School CRM
 * Provides reusable functions for all backend API calls with JWT authentication
 */
// Accept either the backend origin or an origin already ending in /api.
// The Lead API routes are mounted under /api (including POST /api/auth/login).
const configuredApiUrl = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
const API_BASE_URL = configuredApiUrl
  ? (configuredApiUrl.endsWith('/api') ? configuredApiUrl : `${configuredApiUrl}/api`)
  : (import.meta.env.PROD ? '/api' : 'http://localhost:5000/api');
// Token management utilities
export const tokenManager = {
  // Get token from localStorage
  getToken: () => {
    return localStorage.getItem('authToken');
  },

  // Store token in localStorage
  setToken: (token, role) => {
    if (token) {
      localStorage.setItem('authToken', token);
    }
    if (role) {
      localStorage.setItem('role', role);
    }
  },

  // Remove token from localStorage
  removeToken: () => {
    localStorage.removeItem('authToken');
    localStorage.removeItem('role');
    localStorage.removeItem('user');
  },

  // Check if user is authenticated
  isAuthenticated: () => {
    const token = tokenManager.getToken();
    if (!token) return false;

    try {
      // Basic check - decode JWT payload to verify expiration
      const payload = JSON.parse(atob(token.split('.')[1]));
      const currentTime = Date.now() / 1000;
      return payload.exp > currentTime;
    } catch (error) {
      console.error('Invalid token format:', error);
      tokenManager.removeToken();
      return false;
    }
  }
};

// Session expiry: pages call fetch directly as well as through apiRequest, so
// one guard around window.fetch covers them all. A 401 from the API while a
// token is stored means the token expired or was rejected: sign out and send
// the user to the login page, which explains why (session_expired flag).
export const installSessionGuard = () => {
  if (typeof window === 'undefined' || window.__sessionGuardInstalled) return;
  window.__sessionGuardInstalled = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const response = await originalFetch(...args);

    if (response.status === 401 && tokenManager.getToken()) {
      const target = args[0];
      const url = typeof target === 'string' ? target : target?.url || String(target);
      const isApiCall = url.includes('/api/') || (API_BASE_URL && url.startsWith(API_BASE_URL));

      if (isApiCall && !url.includes('/auth/login')) {
        tokenManager.removeToken();
        try { sessionStorage.setItem('session_expired', '1'); } catch { /* storage unavailable */ }
        if (window.location.pathname !== '/login') {
          window.location.replace('/login');
        }
      }
    }

    return response;
  };
};

// Base API configuration
const apiConfig = {
  baseURL: API_BASE_URL,
  timeout: 60000, // 60 seconds
};

// Create headers with authentication
const createAuthHeaders = (additionalHeaders = {}) => {
  const token = tokenManager.getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...additionalHeaders,
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  return headers;
};

// Consistent error shape for every request made through this service.
export class APIError extends Error {
  constructor(message, { status = null, code = null, details = null } = {}) {
    super(message);
    this.name = 'APIError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Generic API request handler. The global session guard above owns 401 logout
// behavior; this function only reports the rejected request to its caller.
const apiRequest = async (endpoint, options = {}) => {
  const {
    method = 'GET',
    body = null,
    headers = {},
    requiresAuth = true,
    signal,
  } = options;

  if (!apiConfig.baseURL) {
    throw new APIError('API URL is not configured. Set VITE_API_URL and redeploy.', {
      code: 'API_URL_NOT_CONFIGURED',
    });
  }

  const url = `${apiConfig.baseURL}${endpoint}`;
  const requestOptions = {
    method,
    headers: requiresAuth
      ? createAuthHeaders(headers)
      : { 'Content-Type': 'application/json', ...headers },
  };

  if (body !== null && body !== undefined && ['POST', 'PUT', 'PATCH'].includes(method)) {
    requestOptions.body = JSON.stringify(body);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), apiConfig.timeout);
  const abortFromCaller = () => controller.abort();

  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abortFromCaller, { once: true });
  }

  try {
    const response = await fetch(url, {
      ...requestOptions,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const responseData = isJson
      ? await response.json().catch(() => null)
      : null;

    if (!response.ok) {
      const message = responseData?.message ||
        (response.status === 401 ? 'Your session is invalid or has expired. Please sign in again.' : `Request failed with status ${response.status}.`);
      throw new APIError(message, {
        status: response.status,
        code: responseData?.code || (response.status === 401 ? 'UNAUTHORIZED' : 'HTTP_ERROR'),
        details: responseData,
      });
    }

    if (isJson) {
      if (responseData === null) {
        throw new APIError('The server returned an invalid JSON response.', {
          status: response.status,
          code: 'INVALID_JSON',
        });
      }

      // Preserve the backend envelope contract while allowing plain JSON payloads.
      if (responseData.success === false) {
        throw new APIError(responseData.message || 'API request failed.', {
          status: response.status,
          code: responseData.code || 'API_REQUEST_FAILED',
          details: responseData,
        });
      }

      return responseData;
    }

    // Non-JSON responses are returned for downloads and other binary endpoints.
    return response;
  } catch (error) {
    if (error.name === 'AbortError') {
      const timedOut = !signal?.aborted;
      throw new APIError(
        timedOut ? 'Request timed out. Please try again.' : 'Request was cancelled.',
        { code: timedOut ? 'REQUEST_TIMEOUT' : 'REQUEST_ABORTED' }
      );
    }
    if (error instanceof APIError) throw error;
    throw new APIError(error.message || 'Network request failed. Check your connection and try again.', {
      code: 'NETWORK_ERROR',
      details: error,
    });
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abortFromCaller);
  }
};

// Authentication API functions
export const authAPI = {
  /**
   * Login user and store token
   * @param {Object} credentials - { email, password }
   * @returns {Promise} User data and token
   */
  login: async (credentials) => {
    try {
      const response = await fetch(`${apiConfig.baseURL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Login failed');
      }

      const result = await response.json();


    if (result.success && result.data.token) {
      tokenManager.setToken(
        result.data.token,
        result.data.user.role
      );

      localStorage.setItem(
        "user",
        JSON.stringify(result.data.user)
      );
    }

      return result;
    } catch (error) {
      console.error('Login failed:', error);
      throw error;
    }
  },

  /**
   * Logout user and clear token
   */
  logout: () => {
    tokenManager.removeToken();
    if (typeof window !== 'undefined') {
      window.location.href = '/login';
    }
  },

  /**
   * Get current user profile
   * @returns {Promise} User profile data
   */
  getProfile: async () => {
    return apiRequest('/auth/me');
  },

  /**
   * Update user profile
   * @param {Object} profileData - Updated profile data
   * @returns {Promise} Updated user data
   */
  updateProfile: async (profileData) => {
    return apiRequest('/auth/profile', {
      method: 'PUT',
      body: profileData,
    });
  },

  /**
   * Change user password
   * @param {Object} passwordData - { currentPassword, newPassword }
   * @returns {Promise} Success message
   */
  changePassword: async (passwordData) => {
    return apiRequest('/auth/change-password', {
      method: 'POST',
      body: passwordData,
    });
  },
};

// Reports and dropdown lookups (the school's own records)
const query = (params = {}) => {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const qs = new URLSearchParams(clean).toString();
  return qs ? `?${qs}` : '';
};

export const reportsAPI = {
  lookups: () => apiRequest('/reports/lookups'),
  sales: (params) => apiRequest(`/reports/sales${query(params)}`),
  performance: (params) => apiRequest(`/reports/performance${query(params)}`),
  leads: (params) => apiRequest(`/reports/leads${query(params)}`),
};

// Dashboard API functions
export const dashboardAPI = {
  /**
   * Fetch dashboard statistics
   * @returns {Promise} Dashboard stats with totalInquiries, conversionRate, activeLeads, enrolledStudents
   */
  getStats: async () => {
    return apiRequest('/dashboard/stats');
  },

  /**
   * Fetch complete dashboard data
   * @returns {Promise} Complete dashboard data
   */
  getCompleteDashboard: async () => {
    return apiRequest('/dashboard');
  },

  /**
   * Fetch dashboard metrics
   * @returns {Promise} Top-level metrics
   */
  getMetrics: async () => {
    return apiRequest('/dashboard/metrics');
  },

  /**
   * Fetch enrollment trend data
   * @param {Object} options - { months: number }
   * @returns {Promise} Trend data
   */
  getEnrollmentTrend: async (options = {}) => {
    const params = new URLSearchParams(options);
    return apiRequest(`/dashboard/enrollment-trend?${params}`);
  },

  /**
   * Fetch status distribution data
   * @returns {Promise} Status distribution chart data
   */
  getStatusDistribution: async () => {
    return apiRequest('/dashboard/status-distribution');
  },

  /**
   * Fetch inquiries by grade data
   * @returns {Promise} Grade distribution data
   */
  getGradeDistribution: async () => {
    return apiRequest('/dashboard/grade-distribution');
  },

  /**
   * Fetch today's overview
   * @returns {Promise} Today's summary data
   */
  getTodayOverview: async () => {
    return apiRequest('/dashboard/today-overview');
  },

};

// Leads API functions
export const leadsAPI = {
  /**
   * Create a new lead
   * @param {Object} leadData - Lead form data
   * @returns {Promise} Created lead object
   */
  create: async (leadData) => {
    return apiRequest('/leads', {
      method: 'POST',
      body: leadData,
    });
  },

  /**
   * Get all leads with optional filters
   * @param {Object} filters - Query parameters
   * @returns {Promise} Array of leads
   */
  getAll: async (filters = {}) => {
    const params = new URLSearchParams(filters);
    const queryString = params.toString();
    return apiRequest(`/leads${queryString ? `?${queryString}` : ''}`);
  },
  getStats: async () => {
    return apiRequest('/leads/stats');
  },

  assign: async (id, assignedTo) => {
    return apiRequest(`/leads/${id}/assign`, {
      method: 'PUT',
      body: { assignedTo: Number(assignedTo) },
    });
  },

  /**
   * Get lead by ID
   * @param {number} id - Lead ID
   * @returns {Promise} Lead object
   */
  getById: async (id) => {
    return apiRequest(`/leads/${id}`);
  },

  /**
   * Update lead
   * @param {number} id - Lead ID
   * @param {Object} leadData - Updated lead data
   * @returns {Promise} Updated lead object
   */
  update: async (id, leadData) => {
    return apiRequest(`/leads/${id}`, {
      method: 'PUT',
      body: leadData,
    });
  },

  /**
   * Delete lead
   * @param {number} id - Lead ID
   * @returns {Promise} Success message
   */
  delete: async (id) => {
    return apiRequest(`/leads/${id}`, {
      method: 'DELETE',
    });
  },

  /**
   * Bulk import leads
   * @param {Array} leadsData - Array of lead objects
   * @returns {Promise} Import results
   */
  bulkImport: async (file) => {
    const formData = new FormData();
    formData.append('file', file);

    const token = tokenManager.getToken();

    const response = await fetch(`${API_BASE_URL}/leads/bulk`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.message || 'Bulk upload failed');
    }

    return result;
  }
}; // ✅ THIS LINE WAS MISSING

export const usersAPI = {

  getCounselors: async () => {
    return apiRequest("/users/counselors");
  }

};

// Activities API functions
export const activitiesAPI = {
  /**
   * Get activities for a lead
   * @param {number} leadId - Lead ID
   * @returns {Promise} Array of activities
   */
  getByLeadId: async (leadId) => {
    return apiRequest(`/activities?leadId=${leadId}`);
  },

  /**
   * Create new activity
   * @param {Object} activityData - Activity data
   * @returns {Promise} Created activity
   */
  create: async (activityData) => {
    return apiRequest('/activities', {
      method: 'POST',
      body: activityData,
    });
  },

  /**
   * Update activity
   * @param {number} id - Activity ID
   * @param {Object} activityData - Updated activity data
   * @returns {Promise} Updated activity
   */
  update: async (id, activityData) => {
    return apiRequest(`/activities/${id}`, {
      method: 'PUT',
      body: activityData,
    });
  },

  /**
   * Delete activity
   * @param {number} id - Activity ID
   * @returns {Promise} Success message
   */
  delete: async (id) => {
    return apiRequest(`/activities/${id}`, {
      method: 'DELETE',
    });
  },
};

// Health check (no auth required)
export const healthAPI = {
  /**
   * Check API health
   * @returns {Promise} Health status
   */
  check: async () => {
    return apiRequest('/health', { requiresAuth: false });
  },
};

// Legacy functions for backward compatibility
/**
 * Fetch dashboard statistics (legacy)
 * @returns {Promise} Dashboard stats
 */
export async function getDashboardStats() {
  return dashboardAPI.getStats();
}

/**
 * Create a new lead (legacy)
 * @param {Object} leadData - Lead form data
 * @returns {Promise} Created lead object
 */
export async function createLead(leadData) {
  return leadsAPI.create(leadData);
}

/**
 * Get all leads (legacy)
 * @returns {Promise} Array of leads
 */
export async function getAllLeads() {
  return leadsAPI.getAll();
}

export const settingsAPI = {
  getSettings: () => apiRequest("/settings"),

  updateProfile: (data) =>
    apiRequest("/settings/profile", {
  method: "PUT",
  body: data,}),

  updateNotifications: (data) =>
    apiRequest("/settings/notifications", {
      method: "PUT",
      body: data,
    }),

  updateSystem: (data) =>
    apiRequest("/settings/system", {
      method: "PUT",
      body: data,
    }),

  changePassword: (data) =>
    apiRequest("/settings/password", {
      method: "PUT",
      body: data,
    }),
};
export const communicationAPI = {
  // All messages of the school (?channel=&search=&page=&limit=)
  list: (params) => apiRequest(`/communications${query(params)}`),

  getHistory: (leadId, params = {}) =>
    apiRequest(`/communications/history/${leadId}${query(params)}`),

  sendEmail: (data) =>
    apiRequest("/communications/email", {
      method: "POST",
      body: data,
    }),

  logCall: (data) =>
    apiRequest("/communications/call", {
      method: "POST",
      body: data,
    }),

  // Which of email / SMS / WhatsApp the school can send through
  getChannels: () => apiRequest("/communications/channels"),

  // { leadId, message, send: true } sends through the school's account;
  // without send it only records a message sent from a phone
  logWhatsApp: (data) =>
    apiRequest("/communications/whatsapp", {
      method: "POST",
      body: data,
    }),

  logSMS: (data) =>
    apiRequest("/communications/sms", {
      method: "POST",
      body: data,
    }),

  updateCommunication: (id, data) =>
    apiRequest(`/communications/${id}`, {
      method: "PUT",
      body: data,
    }),

  deleteCommunication: (id) =>
    apiRequest(`/communications/${id}`, {
      method: "DELETE",
    }),
};

// Export everything as a default object
export default {
  // Token management
  tokenManager,

  // API modules
  auth: authAPI,
  dashboard: dashboardAPI,
  leads: leadsAPI,
  activities: activitiesAPI,
  communication: communicationAPI,
  settings: settingsAPI,
  health: healthAPI,
  users: usersAPI,

  // Legacy functions
  getDashboardStats,
  createLead,
  getAllLeads,
};
export const notificationAPI = {
  getAll: async () => {
    return apiRequest('/notifications');
  },

  getUnreadCount: async () => {
    return apiRequest('/notifications/unread-count');
  },

  markAsRead: async (id) => {
    return apiRequest(`/notifications/${id}/read`, {
      method: 'PATCH',
    });
  },
};
export const taskAPI = {
  getTasks: () => apiRequest("/tasks"),

  createTask: (data) => apiRequest("/tasks", {
      method: "POST",
      body: data,
    }),

  deleteTask: (id) =>
  apiRequest(`/tasks/${id}`, {
    method: "DELETE"
  }),
  updateStatus: (id, status) =>
    apiRequest(`/tasks/${id}/status`, {
      method: "PUT",
      body: { status }
    }),
  updateTask: (id, data) =>
    apiRequest(`/tasks/${id}`, {
      method: "PUT",
      body: data
    })
};

export const leadAPI = {
  getLeads: () => apiRequest("/leads")
};

export const userAPI = {
  getUsers: () => apiRequest("/users")
};

