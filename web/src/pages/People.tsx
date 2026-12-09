import { QRCodeSVG } from 'qrcode.react'
import { useState } from 'react'
import { api, type Member, type Role } from '../api'
import MemberRow from '../components/MemberRow'
import { Badge, Button, Card, ErrorText, PageTitle, useAction } from '../components/ui'
import { useLive, useSession } from '../store'
import { useNow } from '../util'

const roleLabel: Record<Role, string> = { admin: 'Admin', member: 'Member', child: 'Child' }
interface Invite {
  url: string
  role: Role
  expires_at: string
}

/** Household list. Admins can invite (link + QR), change roles, and remove people. */
export default function People() {
  const { user } = useSession()
  const { members, places, reload } = useLive()
  const now = useNow()
  const isAdmin = user?.role === 'admin'
  const [role, setRole] = useState<Role>('member')
  const [invite, setInvite] = useState<Invite | null>(null)
  const [copied, setCopied] = useState(false)
  const { busy, error, run } = useAction()

  const createInvite = () =>
    run(async () => {
      setCopied(false)
      setInvite(await api<Invite>('POST', '/v1/invites', { role }))
    })
  const copy = async () => {
    await navigator.clipboard.writeText(invite!.url)
    setCopied(true)
  }
  const changeRole = (m: Member, r: Role) =>
    run(async () => {
      await api('PATCH', `/v1/members/${m.id}`, { role: r })
      reload()
    })
  const remove = (m: Member) =>
    confirm(`Remove ${m.name}? Their devices, history and events are deleted.`) &&
    run(async () => {
      await api('DELETE', `/v1/members/${m.id}`)
      reload()
    })

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <PageTitle>People</PageTitle>

      {isAdmin && (
        <Card className="space-y-3">
          <h2 className="font-medium">Invite someone</h2>
          <div className="flex gap-2">
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="rounded-lg border border-stone-300 bg-white px-2 text-sm"
            >
              <option value="member">Member</option>
              <option value="child">Child (pausing alerts admins)</option>
              <option value="admin">Admin</option>
            </select>
            <Button onClick={createInvite} disabled={busy}>
              Create invite link
            </Button>
          </div>
          <ErrorText>{error}</ErrorText>
          {invite && (
            <div className="flex flex-col items-center gap-3 rounded-xl bg-stone-50 p-4 sm:flex-row">
              <QRCodeSVG value={invite.url} size={132} />
              <div className="min-w-0 space-y-2 text-sm">
                <p className="break-all font-mono text-xs">{invite.url}</p>
                <p className="text-xs text-stone-500">
                  Single use. Expires {new Date(invite.expires_at).toLocaleDateString()}.
                </p>
                <Button variant="secondary" onClick={copy}>
                  {copied ? 'Copied' : 'Copy link'}
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <Card className="divide-y divide-stone-100 p-2">
        {members.map((m) => (
          <div key={m.id} className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <MemberRow m={m} places={places} now={now} />
            </div>
            {isAdmin && m.id !== user!.id ? (
              <div className="flex items-center gap-1 pr-1">
                <select
                  value={m.role}
                  onChange={(e) => changeRole(m, e.target.value as Role)}
                  className="rounded-lg border border-stone-300 bg-white px-1.5 py-1 text-xs"
                >
                  {Object.entries(roleLabel).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
                <Button variant="ghost" onClick={() => remove(m)} className="text-red-700">
                  Remove
                </Button>
              </div>
            ) : (
              <span className="pr-2">
                <Badge tone={m.role === 'admin' ? 'amber' : 'gray'}>{roleLabel[m.role]}</Badge>
              </span>
            )}
          </div>
        ))}
      </Card>
    </div>
  )
}
