import { Link, useLocation, useNavigate } from 'react-router-dom'

export default function DemoPreviewPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const requestedPath = location.state?.from || location.search

  return (
    <div className="container py-5" data-testid="demo-preview-page">
      <div className="row justify-content-center">
        <div className="col-12 col-md-8 col-lg-6">
          <div className="card border-0 shadow-sm p-4 p-md-5 text-center" style={{ borderRadius: '1.25rem' }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>🚧</div>
            <h1 className="h3 fw-bold mb-2">Module In-Development Preview</h1>
            <p className="text-muted mb-3">
              This module is outside the verified institutional demo slice and is held behind{' '}
              <code>hidden-from-demo</code> until its integration tests pass end-to-end.
            </p>
            {requestedPath && (
              <p className="small text-secondary mb-4">
                Requested path: <code>{requestedPath}</code>
              </p>
            )}
            <div className="d-flex justify-content-center gap-2 flex-wrap">
              <button
                type="button"
                className="btn btn-outline-secondary"
                onClick={() => navigate(-1)}
              >
                Go Back
              </button>
              <Link className="btn btn-primary" to="/login">
                Return to Demo Login
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
