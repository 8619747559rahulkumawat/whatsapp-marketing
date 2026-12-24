import axios from 'axios';
import axiosRetry from 'axios-retry';

const API = axios.create({
  baseURL: '/api',
  timeout: 35000,
  // Send the httpOnly auth cookie with every request. The JWT is never
  // stored in localStorage, so XSS cannot steal it.
  withCredentials: true
});

axiosRetry(API, {
  retries: 1,
  retryDelay: () => 2000,
  retryCondition: (error) => {
    return !error.response || error.code === 'ECONNABORTED';
  }
});

API.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const url = error.config?.url || '';
      const skipEndpoints = ['/messages/poll', '/sessions/status', '/wallet/balance', '/notifications'];
      const isPolling = skipEndpoints.some(e => url.includes(e));
      if (!isPolling) {
        localStorage.removeItem('user');
        if (window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
      }
    }
    return Promise.reject(error);
  }
);

export default API;
