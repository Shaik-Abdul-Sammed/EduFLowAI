import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import Page from '../backupManagement'

describe('BackupManagement page', () => {
  beforeEach(() => {
    global.fetch = jest.fn((url, options) => {
      if (options?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            success: true,
            snapshot: {
              id: 'snap-2026-new',
              filename: 'eduflow-snapshot-live.sql.gz',
              sizeBytes: 2048576,
              recordCount: 450,
              createdAt: new Date().toISOString()
            }
          })
        })
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          healthy: true,
          snapshotCount: 3,
          rowCount: 450,
          retentionLimit: 14,
          snapshots: [
            {
              id: 'snap-01',
              filename: 'eduflow-snapshot-01.sql.gz',
              sizeBytes: 1048576,
              recordCount: 350,
              checksum: 'sha256-abc12345',
              createdAt: new Date('2026-11-20T10:00:00.000Z').toISOString()
            }
          ]
        })
      })
    })
  })

  afterEach(() => {
    delete global.fetch
  })

  it('renders backup metrics and snapshot history', async () => {
    render(<Page />)

    await waitFor(() => {
      expect(screen.getByText(/Database Backup & DRaaS Operations/i)).toBeInTheDocument()
      expect(screen.getByText(/Automated Enterprise Snapshot Vault/i)).toBeInTheDocument()
      expect(screen.getByText('snap-01')).toBeInTheDocument()
    })
  })

  it('creates a snapshot from the page action', async () => {
    render(<Page />)

    await waitFor(() => expect(screen.getByTestId('create-snapshot-btn')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('create-snapshot-btn'))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/backup/snapshot'),
        expect.objectContaining({ method: 'POST' })
      )
    })
  })
})
