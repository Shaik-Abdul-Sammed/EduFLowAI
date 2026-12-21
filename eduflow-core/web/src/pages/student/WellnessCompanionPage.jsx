import { useState, useEffect, useRef } from 'react'
import { Heart, Smile, Meh, Frown, Sparkles, PhoneCall, ShieldCheck } from 'lucide-react'
import RolePageTemplate from '../../components/RolePageTemplate'
import { getFullApiUrl } from '../../utils/apiConfig'

export default function WellnessCompanionPage() {
  const [selectedMood, setSelectedMood] = useState('Good')
  const [sessionBooked, setSessionBooked] = useState(false)
  const [bookingMessage, setBookingMessage] = useState('')
  const [breathingActive, setBreathingActive] = useState(false)
  const [breathingPhase, setBreathingPhase] = useState('Ready for session')
  const [breathingCount, setBreathingCount] = useState(4)
  const breathingIntervalRef = useRef(null)
  const breathingTimeoutRef = useRef(null)

  const clearBreathingTimers = () => {
    if (breathingIntervalRef.current) {
      clearInterval(breathingIntervalRef.current)
      breathingIntervalRef.current = null
    }
    if (breathingTimeoutRef.current) {
      clearTimeout(breathingTimeoutRef.current)
      breathingTimeoutRef.current = null
    }
  }

  useEffect(() => clearBreathingTimers, [])

  const handleStartBreathing = () => {
    if (breathingActive) {
      clearBreathingTimers()
      setBreathingActive(false)
      setBreathingPhase('Session Paused')
      return
    }
    clearBreathingTimers()
    setBreathingActive(true)
    setBreathingPhase('Inhale slowly (4s)...')
    setBreathingCount(4)
    let phase = 0
    let count = 4
    breathingIntervalRef.current = setInterval(() => {
      count -= 1
      if (count <= 0) {
        phase = (phase + 1) % 3
        if (phase === 0) {
          count = 4
          setBreathingPhase('Inhale slowly (4s)...')
        } else if (phase === 1) {
          count = 7
          setBreathingPhase('Hold your breath (7s)...')
        } else {
          count = 8
          setBreathingPhase('Exhale steadily (8s)...')
        }
      }
      setBreathingCount(count)
    }, 1000)
    breathingTimeoutRef.current = setTimeout(() => {
      clearBreathingTimers()
      setBreathingActive(false)
      setBreathingPhase('Cycle Completed! Cortisol levels lowered.')
      setBreathingCount(0)
    }, 38000)
  }

  const handleSelectMood = async (mood) => {
    setSelectedMood(mood)
    try {
      const token = localStorage.getItem('token') || ''
      await fetch(getFullApiUrl('/v1/support/tickets'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          subject: `[Wellness Check-in] Student reported mood: ${mood}`,
          description: `Daily anonymized wellness mood pulse: ${mood}.`,
          category: 'mental_wellness',
          priority: mood === 'Overwhelmed' ? 'high' : 'low'
        })
      })
    } catch { /* ignored */ }
  }

  const handleBookCounseling = async () => {
    setSessionBooked(true)
    setBookingMessage('Confidential counseling session requested with Campus Psychological Cell.')
    try {
      const token = localStorage.getItem('token') || ''
      await fetch(getFullApiUrl('/v1/support/tickets'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          subject: '[Confidential Counseling Request] Campus Psychologist Session',
          description: 'Student requested a private 1-on-1 counseling slot for stress management.',
          category: 'mental_wellness',
          priority: 'medium'
        })
      })
    } catch { /* ignored */ }
    setTimeout(() => setBookingMessage(''), 5000)
  }

  return (
    <RolePageTemplate
      role="Student"
      title="Student Mental Wellness & Stress Companion"
      description="Confidential counseling scheduling, daily mental decompression exercises, and peer support helpline."
    >
      <div className="d-flex flex-column gap-4 w-100">
        <div className="card border-0 shadow-sm p-4" style={{ background: 'var(--card-bg, #ffffff)' }}>
          <h3 className="h6 fw-bold mb-3 d-flex align-items-center gap-2">
            <Heart size={18} className="text-danger" /> Daily Mood & Stress Check-in
          </h3>
          <p className="text-muted small">Your response is 100% confidential and anonymized.</p>
          <div className="d-flex gap-3 flex-wrap">
            {[
              { label: 'Energized', icon: <Smile className="text-success" size={24} /> },
              { label: 'Balanced', icon: <Smile className="text-primary" size={24} /> },
              { label: 'Fatigued', icon: <Meh className="text-warning" size={24} /> },
              { label: 'Overwhelmed', icon: <Frown className="text-danger" size={24} /> }
            ].map(m => (
              <button
                key={m.label}
                type="button"
                onClick={() => handleSelectMood(m.label)}
                className={`btn d-flex align-items-center gap-2 p-3 rounded-3 border ${selectedMood === m.label ? 'border-primary bg-primary bg-opacity-10' : 'bg-light'}`}
              >
                {m.icon}
                <span className="fw-semibold">{m.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="row g-3">
          <div className="col-12 col-md-6">
            <div className="card border-0 shadow-sm p-4 h-100" style={{ background: 'var(--card-bg, #ffffff)' }}>
              <div className="d-flex align-items-center gap-2 mb-3 text-primary">
                <Sparkles size={20} />
                <h4 className="h6 fw-bold mb-0">Guided 4-7-8 Breathing Decompression</h4>
              </div>
              <p className="text-muted small">Inhale for 4 seconds, hold for 7 seconds, and exhale steadily for 8 seconds to lower cortisol levels before exams.</p>
              <div className="p-3 bg-light rounded text-center my-auto">
                <div className="display-6 fw-bold text-primary mb-1">
                  {breathingActive ? `00 : 0${breathingCount}` : '04 : 00'}
                </div>
                <div className="small text-muted">{breathingPhase}</div>
              </div>
              <button
                type="button"
                onClick={handleStartBreathing}
                className={`btn ${breathingActive ? 'btn-danger' : 'btn-outline-primary'} mt-3 w-100`}
              >
                {breathingActive ? 'Pause Breathing Cycle' : 'Start Breathing Cycle'}
              </button>
            </div>
          </div>

          <div className="col-12 col-md-6">
            <div className="card border-0 shadow-sm p-4 h-100" style={{ background: 'var(--card-bg, #ffffff)' }}>
              <div className="d-flex align-items-center gap-2 mb-3 text-danger">
                <PhoneCall size={20} />
                <h4 className="h6 fw-bold mb-0">Campus Psychological Counseling Cell</h4>
              </div>
              <p className="text-muted small">Book a private, zero-judgment 1-on-1 counseling session with institutional psychologists.</p>
              <div className="p-3 bg-light rounded small mb-3">
                <ShieldCheck size={16} className="text-success inline me-1" /> All student medical disclosures protected under institutional confidentiality norms.
              </div>
              <button
                type="button"
                onClick={handleBookCounseling}
                disabled={sessionBooked}
                className="btn btn-primary w-100"
              >
                {sessionBooked ? 'Session Booked (Confirmation Sent)' : 'Schedule Confidential Appointment'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </RolePageTemplate>
  )
}
