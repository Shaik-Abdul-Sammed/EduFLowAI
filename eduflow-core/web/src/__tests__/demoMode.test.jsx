import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DEMO_HIDDEN_PAGES, isDemoMode, isHiddenInDemo } from '../config/demoMode'
import DemoPreviewPage from '../pages/public/DemoPreviewPage'
import Sidebar from '../components/Sidebar'
import { AuthContext } from '../context/AuthContext'

describe('Demo Mode Configuration & Sidebar Filtering', () => {
  const originalEnv = process.env.VITE_DEMO_MODE

  afterEach(() => {
    process.env.VITE_DEMO_MODE = originalEnv
  })

  it('includes blocked student/examSchedule and unverified preview routes in DEMO_HIDDEN_PAGES', () => {
    expect(DEMO_HIDDEN_PAGES).toContain('/student-dashboard/exam-schedule')
    expect(DEMO_HIDDEN_PAGES).toContain('/admin-dashboard/nirf')
    expect(DEMO_HIDDEN_PAGES).toContain('/digital-twin')

    process.env.VITE_DEMO_MODE = 'false'
    expect(isDemoMode()).toBe(false)
    expect(isHiddenInDemo('/admin-dashboard/nirf')).toBe(false)

    process.env.VITE_DEMO_MODE = 'true'
    expect(isDemoMode()).toBe(true)
    expect(isHiddenInDemo('/student-dashboard/exam-schedule')).toBe(true)
    expect(isHiddenInDemo('/admin-dashboard/student-management')).toBe(false)
  })

  it('renders graceful DemoPreviewPage placeholder for hidden routes', () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/demo-preview', state: { from: '/admin-dashboard/nirf' } }]}>
        <DemoPreviewPage />
      </MemoryRouter>
    )

    expect(screen.getByTestId('demo-preview-page')).toBeInTheDocument()
    expect(screen.getByText(/Module In-Development Preview/i)).toBeInTheDocument()
    expect(screen.getByText('/admin-dashboard/nirf')).toBeInTheDocument()
  })

  it('hides preview module sidebar links when VITE_DEMO_MODE=true while keeping verified demo links', () => {
    process.env.VITE_DEMO_MODE = 'true'
    render(
      <AuthContext.Provider value={{ user: { role: 'admin', name: 'Admin Demo' }, logout: jest.fn() }}>
        <MemoryRouter>
          <Sidebar isOpen={true} setOpen={jest.fn()} />
        </MemoryRouter>
      </AuthContext.Provider>
    )

    expect(screen.queryByText(/NIRF Ranking/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/WhatsApp Attendance/i)).not.toBeInTheDocument()
    expect(screen.getByText(/Audit Logs/i)).toBeInTheDocument()
  })
})
