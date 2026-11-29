import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import api from '../utils/axios'
import { socket } from '../utils/socket'

let restorePromise = null
let authGeneration = 0

export const redirectToLogin = () => {
  if (!['/login', '/register'].includes(window.location.pathname)) {
    window.location.href = '/login'
  }
}

export const useAuthStore = create(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isAuthenticated: false,
      hasHydrated: false,
      isRestoring: true,

      setToken: (token) => set({ token, isAuthenticated: Boolean(token) }),
      setHasHydrated: (value) => set({ hasHydrated: value }),
      setUser: (userData) => set({ user: userData }),

      login: async (email, password) => {
        const generation = ++authGeneration
        try {
          const res = await api.post('/auth/login', { email, password })
          const { user, accessToken } = res.data.data
          if (generation !== authGeneration) return { success: false, error: 'Login was superseded' }
          set({
            user: {
              ...user,
              brawlPoints: user.brawlPoints ?? 0,
              ownedItems: user.ownedItems ?? [],
              activeAvatar: user.activeAvatar ?? 'default',
            },
            token: accessToken,
            isAuthenticated: true,
            isRestoring: false,
          })
          if (!socket.connected) socket.connect()
          return { success: true }
        } catch (err) {
          if (generation === authGeneration) set({ isRestoring: false })
          return {
            success: false,
            error: err?.response?.data?.message || err.message || 'Login failed',
          }
        }
      },

      register: async (formData) => {
        try {
          await api.post('/users/register', formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
          })
          return { success: true }
        } catch (err) {
          return {
            success: false,
            error: err?.response?.data?.message || 'Registration failed',
          }
        }
      },

      restoreSession: async () => {
        if (get().isAuthenticated && get().token && get().user) {
          set({ isRestoring: false, hasHydrated: true })
          return true
        }
        if (restorePromise) return restorePromise

        const generation = authGeneration
        set({ isRestoring: true })
        restorePromise = (async () => {
          try {
            const res = await api.post('/auth/refresh')
            const { accessToken } = res.data.data
            if (generation !== authGeneration) return Boolean(get().isAuthenticated)
            set({ token: accessToken, isAuthenticated: true })

            const meRes = await api.get('/auth/me')
            if (generation !== authGeneration) return Boolean(get().isAuthenticated)
            const user = meRes.data.data.user
            set({
              user: {
                ...user,
                brawlPoints: user.brawlPoints ?? 0,
                ownedItems: user.ownedItems ?? [],
                activeAvatar: user.activeAvatar ?? 'default',
              },
              isAuthenticated: true,
            })
            if (!socket.connected) socket.connect()
            return true
          } catch {
            if (generation === authGeneration) {
              socket.disconnect()
              set({ user: null, token: null, isAuthenticated: false })
            }
            return generation !== authGeneration && Boolean(get().isAuthenticated)
          } finally {
            if (generation === authGeneration) set({ isRestoring: false, hasHydrated: true })
            restorePromise = null
          }
        })()
        return restorePromise
      },

      logout: async () => {
        ++authGeneration
        set({ user: null, token: null, isAuthenticated: false, isRestoring: false })
        try {
          await api.post('/auth/logout')
        } catch {}
        socket.disconnect()
      },
    }),
    {
      name: 'auth-storage',
      // Versioned migration discards any access token persisted by the old store.
      version: 1,
      migrate: (persistedState) => ({ user: persistedState?.user ?? null }),
      partialize: (state) => ({ user: state.user }),
      onRehydrateStorage: () => (state) => state?.setHasHydrated(true),
    }
  )
)

socket.auth = (cb) => cb({ token: useAuthStore.getState().token })
socket.on('connect_error', (err) => {
  if (err?.data?.code === 'TOKEN_INVALID') {
    useAuthStore.getState().logout()
    redirectToLogin()
  }
})
