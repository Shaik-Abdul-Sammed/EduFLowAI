import { useState, useEffect, useCallback, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Camera, Video, VideoOff, AlertTriangle, CheckCircle2, Clock, Trash2, Edit3, ShieldAlert } from 'lucide-react'
import apiClient from '../services/apiClient'

const MAX_CLASSROOM_IMAGE_BYTES = 8 * 1024 * 1024

function downscaleLargeClassroomPhoto(dataUrl, rawSizeBytes) {
  return new Promise((resolve) => {
    if (rawSizeBytes <= 2.5 * 1024 * 1024 || typeof document === 'undefined' || typeof Image === 'undefined') {
      return resolve(dataUrl)
    }
    const img = new Image()
    img.onload = () => {
      const maxDim = 2200
      const w = img.naturalWidth || img.width
      const h = img.naturalHeight || img.height
      if (!w || !h || (w <= maxDim && h <= maxDim && rawSizeBytes <= 4 * 1024 * 1024)) {
        return resolve(dataUrl)
      }
      const scale = Math.min(1, maxDim / Math.max(w, h))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(w * scale))
      canvas.height = Math.max(1, Math.round(h * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return resolve(dataUrl)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL('image/jpeg', 0.88))
    }
    img.onerror = () => resolve(dataUrl)
    img.src = dataUrl
  })
}

export default function ClassroomPhotoScanner({
  courseCode,
  courseName,
  section,
  periodLabel,
  sessionDate,
  onScanSynced,
}) {
  const [imagePreview, setImagePreview] = useState('')
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState('')
  const [activeSession, setActiveSession] = useState(null)
  const [sessions, setSessions] = useState([])
  const [editingRoll, setEditingRoll] = useState('')
  const [editStatus, setEditStatus] = useState('PRESENT')
  const [editReason, setEditReason] = useState('')
  const [crudStatusMsg, setCrudStatusMsg] = useState('')
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraLoading, setCameraLoading] = useState(false)
  const [cameraReady, setCameraReady] = useState(false)
  const videoRef = useRef(null)
  const streamRef = useRef(null)

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setCameraOpen(false)
    setCameraLoading(false)
    setCameraReady(false)
  }, [])

  useEffect(() => () => stopCameraStream(), [stopCameraStream])

  useEffect(() => {
    if (!cameraOpen || !streamRef.current || !videoRef.current) return
    const video = videoRef.current
    if (video.srcObject !== streamRef.current) {
      video.srcObject = streamRef.current
    }
    Promise.resolve(video.play?.()).catch(() => {})
    if ((video.videoWidth || 0) > 0 && (video.readyState === undefined || video.readyState >= 2)) {
      setCameraReady(true)
    }
  }, [cameraOpen])

  async function handleOpenLiveCamera() {
    if (typeof navigator === 'undefined' || !navigator?.mediaDevices?.getUserMedia) {
      setScanError('Live camera access is unavailable in this browser/context. Please upload a classroom photo instead.')
      return
    }
    setScanError('')
    setCameraLoading(true)
    setCameraReady(false)
    try {
      let stream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        })
      } catch (primaryErr) {
        const msg = String(primaryErr?.message || '')
        const isConstraintErr =
          primaryErr?.name === 'OverconstrainedError' ||
          primaryErr?.name === 'ConstraintNotSatisfiedError' ||
          /overconstrained|constraint/i.test(msg)
        if (!isConstraintErr) throw primaryErr
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      }
      streamRef.current = stream
      setCameraOpen(true)
      setCameraLoading(false)
      setTimeout(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current
          Promise.resolve(videoRef.current.play?.()).catch(() => {})
        }
      }, 0)
    } catch (err) {
      stopCameraStream()
      setScanError(err?.message ? `Camera access failed: ${err.message}` : 'Camera permission was denied or no camera device was found.')
    }
  }

  const waitForCameraFrame = useCallback(async (timeoutMs = 1500) => {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      const video = videoRef.current
      if (!video) break
      if ((video.readyState === undefined || video.readyState >= 2) && (video.videoWidth || 0) > 0) {
        return true
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return false
  }, [])

  const captureFrameDataUrl = useCallback(() => {
    const video = videoRef.current
    if (!video || typeof document === 'undefined') {
      setScanError('Camera preview is not ready yet. Please wait a second and try again.')
      return null
    }
    if ((video.readyState !== undefined && video.readyState < 2) || (video.srcObject && video.videoWidth === 0)) {
      setScanError('Camera stream is still initializing (0px frame). Wait 1 second until live video appears, then capture.')
      return null
    }
    const vw = video.videoWidth || 1280
    const vh = video.videoHeight || 720
    const scale = Math.min(1, 2200 / Math.max(vw, vh))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(vw * scale))
    canvas.height = Math.max(1, Math.round(vh * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      setScanError('Could not initialize image capture canvas.')
      return null
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.9)
  }, [])

  async function handleCaptureLivePhoto() {
    if (videoRef.current?.srcObject && (videoRef.current.videoWidth || 0) === 0) {
      await waitForCameraFrame()
    }
    const capturedDataUrl = captureFrameDataUrl()
    if (!capturedDataUrl) return
    setScanError('')
    setImagePreview(capturedDataUrl)
    setActiveSession(null)
    stopCameraStream()
  }

  async function handleCaptureAndMatch() {
    if (videoRef.current?.srcObject && (videoRef.current.videoWidth || 0) === 0) {
      await waitForCameraFrame()
    }
    const capturedDataUrl = captureFrameDataUrl()
    if (!capturedDataUrl) return
    setImagePreview(capturedDataUrl)
    setActiveSession(null)
    stopCameraStream()
    await handleRunCvScanWithImage(capturedDataUrl)
  }

  const loadSessions = useCallback(async () => {
    try {
      const res = await apiClient.get('/v1/attendance/photo-sessions', {
        params: { courseCode, section },
      })
      const list = res.data?.sessions || []
      setSessions(list)
    } catch {
      // Non-fatal in offline/unit-test environments without a live backend server
    }
  }, [courseCode, section])

  useEffect(() => {
    loadSessions()
  }, [loadSessions])

  function handlePhotoSelected(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setScanError('Please capture or upload a PNG, JPEG, or WEBP classroom photograph.')
      return
    }
    if (file.size > MAX_CLASSROOM_IMAGE_BYTES) {
      setScanError('Classroom photo exceeds 8 MB limit.')
      return
    }
    setScanError('')
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') return
      if (file.size <= 2.5 * 1024 * 1024) {
        setImagePreview(reader.result)
      } else {
        downscaleLargeClassroomPhoto(reader.result, file.size).then(setImagePreview)
      }
    }
    reader.readAsDataURL(file)
  }

  async function handleRunCvScanWithImage(targetImage) {
    if (!targetImage) {
      setScanError('Capture or choose a classroom photograph first.')
      return
    }
    setScanning(true)
    setScanError('')
    setCrudStatusMsg('')
    try {
      const res = await apiClient.post('/v1/attendance/photo-scan', {
        classroomImage: targetImage,
        courseCode,
        courseName,
        section,
        periodLabel,
        sessionDate,
        retentionDays: 90,
      })
      const session = res.data?.session
      if (session) {
        setActiveSession(session)
        onScanSynced?.(session)
        await loadSessions()
      }
    } catch (err) {
      setScanError(err.response?.data?.error || err.message || 'CV classroom scan failed')
    } finally {
      setScanning(false)
    }
  }

  async function handleRunCvScan() {
    await handleRunCvScanWithImage(imagePreview)
  }

  async function handleResolveAlert(sessionId, alertId, resolutionStatus, assignRoll = undefined) {
    try {
      const res = await apiClient.patch(`/v1/attendance/photo-session/${sessionId}/alerts/${alertId}`, {
        resolutionStatus,
        ...(assignRoll ? { assignRoll } : {}),
        note: `Reviewed in faculty portal (${resolutionStatus})`,
      })
      if (res.data?.session) {
        setActiveSession(res.data.session)
        onScanSynced?.(res.data.session)
        await loadSessions()
      }
    } catch (err) {
      setScanError(err.response?.data?.error || 'Failed to update non-class alert')
    }
  }

  async function handleDelayedRecordSave(e) {
    e.preventDefault()
    if (!activeSession || !editingRoll) return
    if (!editReason.trim()) {
      setScanError('Please enter a brief audit reason for the delayed attendance update.')
      return
    }
    setScanError('')
    try {
      const res = await apiClient.put(
        `/v1/attendance/photo-session/${activeSession.sessionId}/records/${encodeURIComponent(editingRoll)}`,
        { status: editStatus, reason: editReason.trim() }
      )
      if (res.data?.session) {
        setActiveSession(res.data.session)
        onScanSynced?.(res.data.session)
        setCrudStatusMsg(`Updated ${editingRoll} -> ${editStatus} (${res.data.auditEntry?.hoursAfterCapture ?? 0}h after scan)`)
        setEditingRoll('')
        setEditReason('')
        await loadSessions()
      }
    } catch (err) {
      setScanError(err.response?.data?.error || 'Failed to save delayed attendance update')
    }
  }

  async function handleSemesterErase() {
    try {
      const res = await apiClient.post('/v1/attendance/photo-retention/purge', {
        semesterComplete: true,
        semesterCode: activeSession?.semesterCode || '2026-EVEN',
      })
      setCrudStatusMsg(`End-of-semester purge erased ${res.data?.purgedCount ?? 0} session photo(s); attendance records preserved.`)
      if (activeSession?.sessionId) {
        const refreshed = await apiClient.get(`/v1/attendance/photo-session/${activeSession.sessionId}`)
        if (refreshed.data?.session) setActiveSession(refreshed.data.session)
      }
      await loadSessions()
    } catch (err) {
      setScanError(err.response?.data?.error || 'Failed to run semester photo erasure')
    }
  }

  async function handleDeleteSession(sessionId) {
    try {
      await apiClient.delete(`/v1/attendance/photo-session/${sessionId}`)
      if (activeSession?.sessionId === sessionId) setActiveSession(null)
      setCrudStatusMsg(`Session ${sessionId} removed.`)
      await loadSessions()
    } catch (err) {
      setScanError(err.response?.data?.error || 'Failed to delete photo session')
    }
  }

  return (
    <div className="card border-0 shadow-sm mt-3 mb-3" style={{ borderRadius: '1rem', background: 'var(--card-bg, #ffffff)', color: 'var(--app-text, #1e293b)', border: '1px solid var(--border-color, #cbd5e1)' }} data-testid="cv-photo-scanner-card">
      <div className="card-body p-3 p-md-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <h2 className="h6 fw-bold mb-1 d-flex align-items-center gap-2">
              <Camera size={18} className="text-primary" />
              Whole-Class Computer Vision Photo Attendance
            </h2>
            <p className="text-muted small mb-0">
              Upload one wide photograph of the entire classroom. OpenCV YuNet + SFace + Hungarian 1-to-1 matching detects every face, matches students against ID portraits from{' '}
              <Link to="/faculty-dashboard/student-management" className="fw-semibold text-decoration-underline">Student Roster &amp; Photos</Link>, marks <strong>{periodLabel}</strong> attendance, alerts faculty on any unknown or wrong-section person, and erases raw photos after <strong>90 days</strong> or semester completion.
            </p>
          </div>
          <span className="badge bg-primary bg-opacity-10 text-primary border border-primary">
            DPDP 90-Day Auto-Erase
          </span>
        </div>

        <div className="row g-2 align-items-center mb-3">
          <div className="col-12 col-md-5">
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              capture="environment"
              aria-label="Capture or upload classroom photo"
              data-testid="classroom-photo-input"
              className="form-control"
              onChange={handlePhotoSelected}
            />
          </div>
          <div className="col-12 col-md-3 d-flex gap-2">
            {!cameraOpen ? (
              <button
                type="button"
                onClick={handleOpenLiveCamera}
                disabled={cameraLoading || scanning}
                data-testid="open-camera-btn"
                className="btn btn-outline-primary w-100 d-inline-flex align-items-center justify-content-center gap-2"
              >
                <Video size={16} />
                {cameraLoading ? 'Opening Camera...' : 'Use Live Camera'}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCameraStream}
                data-testid="close-camera-btn"
                className="btn btn-outline-danger w-100 d-inline-flex align-items-center justify-content-center gap-2"
              >
                <VideoOff size={16} />
                Close Camera
              </button>
            )}
          </div>
          <div className="col-12 col-md-4 d-flex gap-2">
            <button
              type="button"
              onClick={handleRunCvScan}
              disabled={scanning || !imagePreview}
              data-testid="run-cv-scan-btn"
              className="btn btn-primary w-100 d-inline-flex align-items-center justify-content-center gap-2"
            >
              <Camera size={16} />
              {scanning ? 'Analyzing Classroom Faces...' : 'Scan Class Photo & Mark Attendance'}
            </button>
          </div>
        </div>

        {cameraOpen && (
          <div className="mb-3 p-3 rounded-3 border bg-dark text-white" data-testid="live-camera-panel">
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
              <span className="small fw-semibold d-flex align-items-center gap-2">
                <Video size={15} className="text-info" />
                Live Classroom Camera Preview — Frame all seated students clearly before capturing
                <span className={`badge ${cameraReady ? 'bg-success' : 'bg-secondary'}`}>
                  {cameraReady ? 'Feed Ready' : 'Initializing...'}
                </span>
              </span>
              <div className="d-flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCaptureAndMatch}
                  disabled={scanning}
                  data-testid="capture-and-match-btn"
                  className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
                >
                  <Camera size={14} /> Capture &amp; Mark Attendance
                </button>
                <button
                  type="button"
                  onClick={handleCaptureLivePhoto}
                  data-testid="capture-camera-btn"
                  className="btn btn-success btn-sm d-inline-flex align-items-center gap-1"
                >
                  <Camera size={14} /> Capture Classroom Photo
                </button>
              </div>
            </div>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={() => setCameraReady(true)}
              onCanPlay={() => setCameraReady(true)}
              onPlaying={() => setCameraReady(true)}
              data-testid="classroom-live-video"
              style={{ width: '100%', maxHeight: 300, borderRadius: '0.5rem', backgroundColor: '#000', objectFit: 'cover' }}
            />
          </div>
        )}

        {imagePreview && (
          <div className="mb-3">
            <div style={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}>
              <img
                src={imagePreview}
                alt="Whole classroom capture preview"
                style={{ maxHeight: 280, maxWidth: '100%', display: 'block', borderRadius: '0.75rem', border: '1px solid var(--border-color, #cbd5e1)', objectFit: 'contain' }}
              />
              {activeSession?.imageWidth && activeSession?.imageHeight && (
                <svg
                  viewBox={`0 0 ${activeSession.imageWidth} ${activeSession.imageHeight}`}
                  preserveAspectRatio="none"
                  data-testid="cv-annotated-overlay"
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
                >
                  {(activeSession.records || [])
                    .filter(r => r.faceBox && r.status === 'PRESENT')
                    .map(r => (
                      <g key={`box-${r.rollNumber}`}>
                        <rect
                          x={r.faceBox.x}
                          y={r.faceBox.y}
                          width={r.faceBox.w}
                          height={r.faceBox.h}
                          fill="none"
                          stroke="#10B981"
                          strokeWidth={Math.max(3, activeSession.imageWidth * 0.004)}
                        />
                        <text
                          x={r.faceBox.x}
                          y={Math.max(18, r.faceBox.y - 6)}
                          fill="#10B981"
                          fontSize={Math.max(14, Math.round(activeSession.imageHeight * 0.032))}
                          fontWeight="bold"
                        >
                          {r.rollNumber} ({Math.round((r.matchConfidence || 0) * 100)}%)
                        </text>
                      </g>
                    ))}
                  {(activeSession.nonClassAlerts || [])
                    .filter(a => a.faceBox)
                    .map(a => {
                      const strokeColor = a.classification === 'WRONG_CLASS_STUDENT' ? '#F59E0B' : '#EF4444'
                      return (
                        <g key={`box-${a.id}`}>
                          <rect
                            x={a.faceBox.x}
                            y={a.faceBox.y}
                            width={a.faceBox.w}
                            height={a.faceBox.h}
                            fill="none"
                            stroke={strokeColor}
                            strokeWidth={Math.max(3, activeSession.imageWidth * 0.004)}
                          />
                          <text
                            x={a.faceBox.x}
                            y={Math.max(18, a.faceBox.y - 6)}
                            fill={strokeColor}
                            fontSize={Math.max(14, Math.round(activeSession.imageHeight * 0.032))}
                            fontWeight="bold"
                          >
                            {a.matchedRoll || 'UNKNOWN'}
                          </text>
                        </g>
                      )
                    })}
                </svg>
              )}
            </div>
            {!cameraOpen && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={handleOpenLiveCamera}
                  className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                >
                  <Video size={14} /> Retake with Live Camera
                </button>
              </div>
            )}
          </div>
        )}

        {scanError && (
          <div className="alert alert-danger py-2 px-3 small" data-testid="cv-scan-error">
            {scanError}
          </div>
        )}

        {crudStatusMsg && (
          <div className="alert alert-success py-2 px-3 small" data-testid="cv-crud-status">
            <CheckCircle2 size={14} className="me-1" /> {crudStatusMsg}
          </div>
        )}

        {activeSession && (
          <div className="mt-3 pt-3 border-top" data-testid="cv-active-session-summary">
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
              <div className="small">
                <strong>Session:</strong> <code>{activeSession.sessionId}</code> &bull;{' '}
                Detected: <strong>{activeSession.detectedFacesCount}</strong> faces &bull;{' '}
                Matched: <strong className="text-success">{activeSession.matchedCount}</strong> &bull;{' '}
                Non-Class Alerts: <strong className="text-danger">{activeSession.unknownPersonCount}</strong>
              </div>
              <div className="small text-muted d-flex align-items-center gap-1">
                <Clock size={13} />
                {activeSession.imageErased
                  ? `Photo Erased (${activeSession.erasureReason})`
                  : `Auto-erases: ${new Date(activeSession.photoExpiresAt).toLocaleDateString()}`}
              </div>
            </div>

            {/* Recognition Diagnostics: explains clearly why a photo had 0 detections or 0 matches */}
            {(activeSession.diagnosticReasons?.length > 0 || activeSession.detectedFacesCount === 0 || (activeSession.matchedCount === 0 && activeSession.detectedFacesCount > 0)) && (
              <div className="alert alert-warning py-2 px-3 small mb-3" data-testid="cv-diagnostics-alert">
                <div className="fw-bold mb-1">Face Recognition Diagnostics ({activeSession.section})</div>
                <ul className="mb-0 ps-3">
                  {(activeSession.diagnosticReasons || []).map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                  {(!activeSession.diagnosticReasons || activeSession.diagnosticReasons.length === 0) && activeSession.detectedFacesCount === 0 && (
                    <li>No face was detected in this photo. Ensure clear lighting, unobstructed faces, and wait 1s after opening live camera before capturing.</li>
                  )}
                  {(!activeSession.diagnosticReasons || activeSession.diagnosticReasons.length === 0) && activeSession.matchedCount === 0 && activeSession.detectedFacesCount > 0 && (
                    <li>
                      Faces detected ({activeSession.detectedFacesCount}), but none matched {activeSession.section} portraits. Enroll student ID portraits in Student Roster / Student Profile or approve the detected alert below.
                    </li>
                  )}
                </ul>
              </div>
            )}

            {/* Non-Class / Unknown Person Faculty Alerts */}
            {activeSession.nonClassAlerts?.length > 0 && (
              <div className="alert alert-danger mb-3" data-testid="cv-non-class-alerts">
                <div className="fw-bold d-flex align-items-center gap-2 mb-2">
                  <ShieldAlert size={16} />
                  Faculty Alert: {activeSession.nonClassAlerts.length} Person(s) Not Enrolled in {activeSession.section}
                </div>
                <div className="d-grid gap-2">
                  {activeSession.nonClassAlerts.map(alert => (
                    <div
                      key={alert.id}
                      className="p-2 bg-white rounded border d-flex flex-wrap align-items-center justify-content-between gap-2 text-dark"
                    >
                      <div className="d-flex align-items-center gap-2">
                        {alert.cropDataUrl && (
                          <img
                            src={alert.cropDataUrl}
                            alt="Unmatched classroom face crop"
                            style={{ width: 44, height: 44, borderRadius: '0.5rem', objectFit: 'cover', border: '1px solid #ef4444' }}
                          />
                        )}
                        <div className="small">
                          <div className="fw-bold d-flex align-items-center gap-1">
                            <AlertTriangle size={13} className="text-danger" />
                            {alert.classification === 'WRONG_CLASS_STUDENT'
                              ? `Wrong Section Student (${alert.matchedRoll} — ${alert.matchedSection})`
                              : 'Unrecognized Person / Non-Class Visitor'}
                          </div>
                          <div className="text-muted">{alert.message}</div>
                          <div className="text-secondary">
                            Status: <strong>{alert.resolutionStatus}</strong>
                          </div>
                        </div>
                      </div>
                      {alert.resolutionStatus === 'OPEN' && (
                        <div className="btn-group btn-group-sm flex-wrap">
                          {alert.matchedRoll && (
                            <button
                              type="button"
                              className="btn btn-success"
                              onClick={() => handleResolveAlert(activeSession.sessionId, alert.id, 'REASSIGNED_STUDENT', alert.matchedRoll)}
                            >
                              Mark {alert.matchedRoll} Present
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-outline-secondary"
                            onClick={() => handleResolveAlert(activeSession.sessionId, alert.id, 'DISMISSED_VISITOR')}
                          >
                            Dismiss Guest
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline-danger"
                            onClick={() => handleResolveAlert(activeSession.sessionId, alert.id, 'ESCALATED_SECURITY')}
                          >
                            Notify Proctor
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Delayed Teacher Attendance CRUD */}
            <div className="p-3 bg-body-tertiary rounded-3 border mb-3">
              <div className="fw-semibold small mb-2 d-flex align-items-center gap-1">
                <Edit3 size={14} /> Delayed Attendance Correction CRUD (Allowed within 7 days of capture)
              </div>
              <form className="row g-2 align-items-end" onSubmit={handleDelayedRecordSave} data-testid="cv-delayed-crud-form">
                <div className="col-12 col-md-4">
                  <label htmlFor="cv-edit-roll" className="form-label small mb-1">Student</label>
                  <select
                    id="cv-edit-roll"
                    className="form-select form-select-sm"
                    value={editingRoll}
                    onChange={e => setEditingRoll(e.target.value)}
                  >
                    <option value="">Select student in session...</option>
                    {(activeSession.records || []).map(r => (
                      <option key={r.rollNumber} value={r.rollNumber}>
                        {r.rollNumber} — {r.name} ({r.status})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-6 col-md-2">
                  <label htmlFor="cv-edit-status" className="form-label small mb-1">New Status</label>
                  <select
                    id="cv-edit-status"
                    className="form-select form-select-sm"
                    value={editStatus}
                    onChange={e => setEditStatus(e.target.value)}
                  >
                    <option value="PRESENT">PRESENT</option>
                    <option value="ABSENT">ABSENT</option>
                    <option value="LATE">LATE</option>
                    <option value="OD">OD</option>
                  </select>
                </div>
                <div className="col-6 col-md-4">
                  <label htmlFor="cv-edit-reason" className="form-label small mb-1">Update Reason *</label>
                  <input
                    id="cv-edit-reason"
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="e.g. Back-row student verified 2h post-class"
                    value={editReason}
                    onChange={e => setEditReason(e.target.value)}
                  />
                </div>
                <div className="col-12 col-md-2">
                  <button type="submit" className="btn btn-sm btn-primary w-100" disabled={!editingRoll}>
                    Update Record
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {sessions.length > 0 && (
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-2 border-top small">
            <div>
              <strong>Saved Photo Sessions ({sessions.length}):</strong>{' '}
              {sessions.slice(0, 3).map(s => (
                <span key={s.sessionId} className="me-2">
                  <button
                    type="button"
                    className="btn btn-link btn-sm p-0 me-1"
                    onClick={async () => {
                      const detail = await apiClient.get(`/v1/attendance/photo-session/${s.sessionId}`)
                      if (detail.data?.session) setActiveSession(detail.data.session)
                    }}
                  >
                    {s.sessionDate} ({s.matchedCount}P/{s.unknownPersonCount}Alert)
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${s.sessionId}`}
                    className="btn btn-link btn-sm text-danger p-0"
                    onClick={() => handleDeleteSession(s.sessionId)}
                  >
                    <Trash2 size={12} />
                  </button>
                </span>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-sm btn-outline-danger"
              onClick={handleSemesterErase}
              data-testid="semester-erase-btn"
            >
              Erase Semester Photos (Keep Marks)
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
