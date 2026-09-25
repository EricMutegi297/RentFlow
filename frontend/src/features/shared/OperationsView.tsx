import { useState } from 'react'
import { Check, Edit3, MessageSquare, Plus, Send, Trash2, Wrench } from 'lucide-react'
import { EmptyState, SectionHeading } from '../../layouts/DashboardShell'
import { propertyName, shortDate } from '../../services/format'
import type { MaintenanceIssue, Notice, Workspace, WorkspaceAction } from '../../types'

export function OperationsView({ workspace, locked, onAction, mode = 'both' }: { workspace: Workspace; locked: boolean; onAction: WorkspaceAction; mode?: 'both' | 'maintenance' | 'notices' }) {
  const tenantUser = workspace.currentUser.role === 'tenant'
  const [maintenance, setMaintenance] = useState({ propertyId: workspace.currentUser.propertyId || workspace.properties[0]?.id || '', title: '', description: '', priority: 'medium' })
  const [notice, setNotice] = useState({ propertyId: '', title: '', message: '' })
  const [editingNotice, setEditingNotice] = useState<string | null>(null)
  const [comment, setComment] = useState<Record<string, string>>({})

  const submitMaintenance = async () => {
    if (await onAction('/maintenance', maintenance)) setMaintenance({ ...maintenance, title: '', description: '' })
  }
  const submitNotice = async () => {
    const ok = await onAction(editingNotice ? `/notices/${editingNotice}` : '/notices', notice, editingNotice ? 'PUT' : 'POST')
    if (ok) { setNotice({ propertyId: '', title: '', message: '' }); setEditingNotice(null) }
  }
  const editNotice = (item: Notice) => { setEditingNotice(item.id); setNotice({ propertyId: item.propertyId || '', title: item.title, message: item.message }) }
  const updateIssue = (issue: MaintenanceIssue, body: Record<string, unknown>) => void onAction(`/maintenance/${issue.id}`, body, 'PUT')

  return <div className="page-stack">
    <section className="split-grid">
      {mode !== 'notices' && <div className="panel form-panel"><SectionHeading title={tenantUser ? 'Report a maintenance issue' : 'Log maintenance work'} description="Track priority, ownership, progress and discussion in one thread." /><div className="form-grid two-columns">
        {!tenantUser && <label><span>Property</span><select value={maintenance.propertyId} onChange={(event) => setMaintenance({ ...maintenance, propertyId: event.target.value })}>{workspace.properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>}
        <label><span>Priority</span><select value={maintenance.priority} onChange={(event) => setMaintenance({ ...maintenance, priority: event.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
        <label className="span-two"><span>Issue title</span><input value={maintenance.title} onChange={(event) => setMaintenance({ ...maintenance, title: event.target.value })} /></label>
        <label className="span-two"><span>Description</span><textarea rows={3} value={maintenance.description} onChange={(event) => setMaintenance({ ...maintenance, description: event.target.value })} /></label>
      </div><div className="form-actions"><button className="primary-button" disabled={locked || !maintenance.title} onClick={() => void submitMaintenance()}><Plus size={17} /> Submit request</button></div></div>}

      {!tenantUser && mode !== 'maintenance' && <div className="panel form-panel"><SectionHeading title={editingNotice ? 'Edit tenant notice' : 'Publish tenant notice'} description="Target one property or leave blank for the full portfolio." /><div className="form-grid two-columns">
        <label><span>Property</span><select value={notice.propertyId} onChange={(event) => setNotice({ ...notice, propertyId: event.target.value })}><option value="">All properties</option>{workspace.properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>
        <label><span>Title</span><input value={notice.title} onChange={(event) => setNotice({ ...notice, title: event.target.value })} /></label>
        <label className="span-two"><span>Message</span><textarea rows={4} value={notice.message} onChange={(event) => setNotice({ ...notice, message: event.target.value })} /></label>
      </div><div className="form-actions"><button className="primary-button" disabled={locked || !notice.title || !notice.message} onClick={() => void submitNotice()}><Send size={17} /> {editingNotice ? 'Update notice' : 'Publish notice'}</button>{editingNotice && <button className="secondary-button" onClick={() => { setEditingNotice(null); setNotice({ propertyId: '', title: '', message: '' }) }}>Cancel</button>}</div></div>}
    </section>

    {mode !== 'notices' && <section className="panel"><SectionHeading title="Maintenance board" description={`${workspace.summary.openMaintenance} active requests`} />
      {workspace.maintenanceIssues.length === 0 ? <EmptyState><Wrench size={28} /><strong>No maintenance requests</strong></EmptyState> : <div className="issue-list">{workspace.maintenanceIssues.map((issue) => <article className="issue-row" key={issue.id}>
        <div className="issue-main"><div className="issue-title"><span className={`priority-dot ${issue.priority}`} /><div><strong>{issue.title}</strong><span>{propertyName(workspace.properties, issue.propertyId)} · {shortDate(issue.createdAt)} · reported by {issue.createdByName}</span></div></div>{issue.description && <p>{issue.description}</p>}
          {issue.comments?.length > 0 && <div className="comment-thread">{issue.comments.map((item) => <div key={item.id}><strong>{item.authorName}</strong><span>{item.message}</span></div>)}</div>}
          <div className="comment-entry"><input placeholder="Add an update" value={comment[issue.id] || ''} onChange={(event) => setComment({ ...comment, [issue.id]: event.target.value })} /><button className="icon-button" title="Post comment" disabled={!comment[issue.id]} onClick={() => { void onAction(`/maintenance/${issue.id}/comments`, { message: comment[issue.id] }).then((ok) => { if (ok) setComment({ ...comment, [issue.id]: '' }) }) }}><MessageSquare size={17} /></button></div>
        </div>
        <div className="issue-controls"><span className={`status-badge ${issue.priority}`}>{issue.priority}</span>{tenantUser ? <span className={`status-badge ${issue.status}`}>{issue.status}</span> : <select value={issue.status} onChange={(event) => updateIssue(issue, { status: event.target.value })} disabled={locked}><option value="open">Open</option><option value="in-progress">In progress</option><option value="resolved">Resolved</option></select>}</div>
      </article>)}</div>}
    </section>}

    {mode !== 'maintenance' && <section className="panel"><SectionHeading title="Tenant notices" description={tenantUser ? 'Updates from your property team.' : 'Published communications and read delivery.'} />
      {workspace.notices.length === 0 ? <EmptyState><Send size={28} /><strong>No notices published</strong></EmptyState> : <div className="notice-grid">{workspace.notices.map((item) => <article className={item.read === false ? 'notice-card unread' : 'notice-card'} key={item.id}><div><span className="eyebrow">{item.propertyId ? propertyName(workspace.properties, item.propertyId) : 'All properties'}</span><h3>{item.title}</h3><p>{item.message}</p><small>{shortDate(item.createdAt)} · {item.createdByName}</small></div><div className="row-actions">{tenantUser ? item.read === false && <button className="secondary-button" onClick={() => void onAction(`/notices/${item.id}/read`, {})}><Check size={16} /> Mark read</button> : <><button className="icon-button" title="Edit notice" onClick={() => editNotice(item)}><Edit3 size={16} /></button><button className="icon-button danger" title="Delete notice" onClick={() => { if (window.confirm(`Delete ${item.title}?`)) void onAction(`/notices/${item.id}`, {}, 'DELETE') }}><Trash2 size={16} /></button></>}</div></article>)}</div>}
    </section>}
  </div>
}
