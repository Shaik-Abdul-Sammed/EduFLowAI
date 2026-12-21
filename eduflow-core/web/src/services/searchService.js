import axios from 'axios'
import { getApiBaseURL } from '../config/apiConfig'

function getApi() {
  const token = typeof localStorage !== 'undefined'
    ? (localStorage.getItem('accessToken') || localStorage.getItem('token') || '')
    : ''
  return axios.create({
    baseURL: getApiBaseURL(),
    timeout: 5000,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  })
}

export async function getRecentSearches(role) {
  if (!role) return []
  const api = getApi()
  const response = await api.get('/search/recent', { params: { role } })
  return response.data?.items ?? []
}

export async function saveRecentSearch({ role, query, routePath }) {
  if (!role || !routePath) return
  const api = getApi()
  await api.post('/search/recent', { role, query, routePath })
}
