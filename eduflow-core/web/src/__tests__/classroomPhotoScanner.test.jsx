import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ClassroomPhotoScanner from '../components/ClassroomPhotoScanner'
import AttendanceOverviewPage from '../pages/student/attendanceOverview'
import apiClient from '../services/apiClient'
import * as wakeUpModule from '../utils/wakeUpHandler'

jest.mock('../services/apiClient')
jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 80, name: 'Aarav CSE', role: 'student', rollNumber: '22CV001' } })
}))

describe('ClassroomPhotoScanner & Student Period Portal Integration', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    apiClient.get.mockResolvedValue({ data: { success: true, sessions: [] } })
  })

  it('scans a classroom photo, displays non-class faculty alert, and runs delayed CRUD + semester erasure', async () => {
    const onScanSynced = jest.fn()
    const mockSession = {
      sessionId: 'CV-CS301-TEST1',
      courseCode: 'CS301',
      section: 'CSE-6A',
      periodLabel: 'Period 2: 10:00 - 11:00 AM',
      sessionDate: '2026-12-05',
      semesterCode: '2026-EVEN',
      imageWidth: 1120,
      imageHeight: 340,
      photoExpiresAt: '2027-03-05T00:00:00.000Z',
      imageErased: false,
      detectedFacesCount: 2,
      matchedCount: 1,
      unknownPersonCount: 1,
      records: [
        { rollNumber: '22CV001', name: 'Aarav CSE', status: 'PRESENT', matchConfidence: 0.78, faceBox: { x: 40, y: 58, w: 220, h: 220 } },
        { rollNumber: '22CV005', name: 'Ishaan Absent', status: 'ABSENT', matchConfidence: 0 },
      ],
      nonClassAlerts: [
        {
          id: 'ALERT-1',
          classification: 'UNREGISTERED_PERSON',
          message: 'Unrecognized person detected in CSE-6A classroom photo',
          cropDataUrl: 'data:image/jpeg;base64,AAAA',
          faceBox: { x: 310, y: 58, w: 220, h: 220 },
          resolutionStatus: 'OPEN',
        },
      ],
    }

    apiClient.post
      .mockResolvedValueOnce({ data: { success: true, session: mockSession } })
      .mockResolvedValueOnce({ data: { success: true, purgedCount: 1 } })
    apiClient.get
      .mockResolvedValueOnce({ data: { success: true, sessions: [] } })
      .mockResolvedValueOnce({ data: { success: true, sessions: [mockSession] } })
      .mockResolvedValueOnce({ data: { success: true, sessions: [{ ...mockSession, records: [{ ...mockSession.records[0] }, { rollNumber: '22CV005', name: 'Ishaan Absent', status: 'PRESENT' }] }] } })
      .mockResolvedValueOnce({ data: { success: true, session: { ...mockSession, imageErased: true, erasureReason: 'END_OF_SEMESTER_ERASURE' } } })
      .mockResolvedValueOnce({ data: { success: true, sessions: [] } })
    apiClient.put.mockResolvedValueOnce({
      data: {
        success: true,
        auditEntry: { hoursAfterCapture: 2.5 },
        session: { ...mockSession, records: [{ ...mockSession.records[0] }, { rollNumber: '22CV005', name: 'Ishaan Absent', status: 'PRESENT' }] },
      },
    })

    // Mock FileReader cleanly in jsdom
    const originalFileReader = global.FileReader
    global.FileReader = class {
      readAsDataURL() {
        this.result = 'data:image/jpeg;base64,CLASSROOM_DATA'
        this.onload?.()
      }
    }

    render(
      <MemoryRouter>
        <ClassroomPhotoScanner
          courseCode="CS301"
          courseName="Operating Systems"
          section="CSE-6A"
          periodLabel="Period 2: 10:00 - 11:00 AM"
          sessionDate="2026-12-05"
          onScanSynced={onScanSynced}
        />
      </MemoryRouter>
    )

    const fileInput = screen.getByTestId('classroom-photo-input')
    fireEvent.change(fileInput, { target: { files: [new File(['img'], 'class.jpg', { type: 'image/jpeg' })] } })
    fireEvent.click(screen.getByTestId('run-cv-scan-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('cv-non-class-alerts')).toBeInTheDocument()
    })
    expect(screen.getByTestId('cv-annotated-overlay')).toBeInTheDocument()
    expect(onScanSynced).toHaveBeenCalledWith(mockSession)

    // Delayed CRUD update on ABSENT student
    fireEvent.change(screen.getByLabelText(/Student/i), { target: { value: '22CV005' } })
    fireEvent.change(screen.getByLabelText(/New Status/i), { target: { value: 'PRESENT' } })
    fireEvent.change(screen.getByLabelText(/Update Reason/i), { target: { value: 'Verified late arrival' } })
    fireEvent.submit(screen.getByTestId('cv-delayed-crud-form'))

    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith(
        '/v1/attendance/photo-session/CV-CS301-TEST1/records/22CV005',
        { status: 'PRESENT', reason: 'Verified late arrival' }
      )
    })

    // End-of-semester photo erasure
    fireEvent.click(screen.getByTestId('semester-erase-btn'))
    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith('/v1/attendance/photo-retention/purge', expect.objectContaining({ semesterComplete: true }))
    })

    global.FileReader = originalFileReader
  })

  it('displays period-level CV photo attendance directly in the Student Portal', async () => {
    jest.spyOn(wakeUpModule, 'wakeUpFetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        attendancePercentage: 92.5,
        periodRecords: [
          {
            sessionId: 'CV-CS301-1',
            date: '2026-12-05',
            period: 'Period 2: 10:00 - 11:00 AM',
            courseCode: 'CS301',
            status: 'PRESENT',
            source: 'CV_CLASSROOM_SCAN',
            matchConfidence: 0.78,
          },
        ],
        records: [],
      }),
    })

    render(
      <MemoryRouter>
        <AttendanceOverviewPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByTestId('student-period-attendance-table')).toBeInTheDocument()
    })
    expect(screen.getByText(/Period 2: 10:00 - 11:00 AM/i)).toBeInTheDocument()
    expect(screen.getByText(/CV Photo Scan \(78%\)/i)).toBeInTheDocument()
  })

  it('opens live camera feed when granted and reports permission denial gracefully', async () => {
    const mockStop = jest.fn()
    const origMedia = navigator.mediaDevices
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: jest.fn().mockResolvedValueOnce({
          getTracks: () => [{ stop: mockStop }],
        }),
      },
    })

    const { unmount } = render(
      <MemoryRouter>
        <ClassroomPhotoScanner
          courseCode="CS301"
          courseName="Computer Vision"
          section="CSE-6A"
          periodLabel="Period 1: 09:00 - 10:00 AM"
          sessionDate="2026-12-07"
        />
      </MemoryRouter>
    )

    fireEvent.click(screen.getByTestId('open-camera-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('classroom-live-video')).toBeInTheDocument()
    })
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1)

    unmount()
    expect(mockStop).toHaveBeenCalled()

    // Permission denied check
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: jest.fn().mockRejectedValueOnce(new Error('Permission denied')),
      },
    })
    render(
      <MemoryRouter>
        <ClassroomPhotoScanner
          courseCode="CS301"
          courseName="Computer Vision"
          section="CSE-6A"
          periodLabel="Period 1: 09:00 - 10:00 AM"
          sessionDate="2026-12-07"
        />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByTestId('open-camera-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('cv-scan-error')).toHaveTextContent(/Permission denied/i)
    })

    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: origMedia })
  })

  it('falls back to default camera constraints on OverconstrainedError and captures + scans live video frame', async () => {
    const origMedia = navigator.mediaDevices
    const origGetContext = HTMLCanvasElement.prototype.getContext
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL
    const mockStop = jest.fn()

    HTMLCanvasElement.prototype.getContext = jest.fn(() => ({ drawImage: jest.fn() }))
    HTMLCanvasElement.prototype.toDataURL = jest.fn(() => 'data:image/jpeg;base64,/9j/livecapture')

    const constraintErr = new Error('Constraint not satisfied')
    constraintErr.name = 'OverconstrainedError'
    const getUserMediaMock = jest.fn()
      .mockRejectedValueOnce(constraintErr)
      .mockResolvedValueOnce({ getTracks: () => [{ stop: mockStop }] })

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    })

    apiClient.post.mockResolvedValueOnce({
      data: {
        session: {
          sessionId: 'CV_LIVE_1',
          sessionDate: '2026-12-24',
          detectedFacesCount: 1,
          matchedCount: 1,
          absentCount: 0,
          unknownPersonCount: 0,
          executionMs: 210,
          status: 'COMMITTED',
          records: [
            { rollNumber: 'SS26', name: 'Ananya Sharma', status: 'PRESENT', source: 'CV_YUNET_SFACE', matchConfidence: 0.78 },
          ],
          nonClassAlerts: [],
        },
      },
    })

    render(
      <MemoryRouter>
        <ClassroomPhotoScanner
          courseCode="CS301"
          courseName="Computer Vision"
          section="CSE-6A"
          periodLabel="Period 1: 09:00 - 10:00 AM"
          sessionDate="2026-12-24"
        />
      </MemoryRouter>
    )

    fireEvent.click(screen.getByTestId('open-camera-btn'))
    const videoEl = await screen.findByTestId('classroom-live-video')
    expect(getUserMediaMock).toHaveBeenCalledTimes(2)
    expect(getUserMediaMock).toHaveBeenNthCalledWith(2, { video: true, audio: false })

    Object.defineProperty(videoEl, 'readyState', { configurable: true, value: 4 })
    Object.defineProperty(videoEl, 'videoWidth', { configurable: true, value: 1280 })
    Object.defineProperty(videoEl, 'videoHeight', { configurable: true, value: 720 })
    fireEvent.loadedMetadata(videoEl)

    fireEvent.click(screen.getByTestId('capture-and-match-btn'))
    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        '/v1/attendance/photo-scan',
        expect.objectContaining({
          classroomImage: 'data:image/jpeg;base64,/9j/livecapture',
          courseCode: 'CS301',
          section: 'CSE-6A',
        })
      )
      expect(screen.getByTestId('cv-active-session-summary')).toHaveTextContent('Ananya Sharma')
    })

    HTMLCanvasElement.prototype.getContext = origGetContext
    HTMLCanvasElement.prototype.toDataURL = origToDataURL
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: origMedia })
  })
})
