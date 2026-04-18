import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, UserX, ChevronDown, Loader2, Search } from "lucide-react";
import { adminApi, type AdminUser, type AdminRole, type AdminMe } from "@/lib/admin-api";
import { ConfirmDialog } from "@/components/admin2/ConfirmDialog";
import { StatusBadge } from "@/components/admin2/StatusBadge";
import { Pagination } from "@/components/admin2/Pagination";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

const PAGE_SIZE = 10;

const ROLES: AdminRole[] = ["viewer", "editor", "superadmin"];
const ROLE_COLORS: Record<AdminRole, string> = {
  superadmin: "text-amber-400 bg-amber-500/10 border-amber-500/30",
  editor: "text-blue-400 bg-blue-500/10 border-blue-500/30",
  viewer: "text-white/40 bg-white/5 border-white/10",
};

function RoleBadge({ role }: { role: AdminRole }) {
  return (
    <span className={`inline-flex text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded border ${ROLE_COLORS[role]}`}>
      {role}
    </span>
  );
}

export default function AdminUsersPage({ me }: { me: AdminMe }) {
  const qc = useQueryClient();
  const { data: users, isLoading } = useQuery({ queryKey: ["admin2", "admin-users"], queryFn: adminApi.adminUsers.list });

  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [addOpen, setAddOpen] = useState(false);
  const [addEmail, setAddEmail] = useState("");
  const [addRole, setAddRole] = useState<AdminRole>("viewer");
  const [addSaving, setAddSaving] = useState(false);
  const [deactivating, setDeactivating] = useState<AdminUser | null>(null);
  const [deactPending, setDeactPending] = useState(false);
  const [roleChanging, setRoleChanging] = useState<number | null>(null);

  const isSuperadmin = me.role === "superadmin";

  const filtered = useMemo(() => {
    if (!users) return [];
    const q = search.toLowerCase();
    if (!q) return users;
    return users.filter(u => u.email.toLowerCase().includes(q) || u.role.includes(q));
  }, [users, search]);

  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

  const handleAdd = async () => {
    if (!addEmail.trim() || !addEmail.includes("@")) { toast.error("Enter a valid email address"); return; }
    setAddSaving(true);
    try {
      await adminApi.adminUsers.add(addEmail.trim(), addRole);
      await qc.invalidateQueries({ queryKey: ["admin2", "admin-users"] });
      toast.success("Admin user added");
      setAddOpen(false);
      setAddEmail("");
      setAddRole("viewer");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setAddSaving(false); }
  };

  const handleRoleChange = async (user: AdminUser, role: AdminRole) => {
    setRoleChanging(user.id);
    try {
      await adminApi.adminUsers.updateRole(user.id, role);
      await qc.invalidateQueries({ queryKey: ["admin2", "admin-users"] });
      toast.success("Role updated");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setRoleChanging(null); }
  };

  const handleDeactivate = async () => {
    if (!deactivating) return;
    setDeactPending(true);
    try {
      await adminApi.adminUsers.deactivate(deactivating.id);
      await qc.invalidateQueries({ queryKey: ["admin2", "admin-users"] });
      toast.success("Admin access revoked");
      setDeactivating(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setDeactPending(false); }
  };

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-white">Admin Users</h1>
          <p className="text-sm text-white/40 mt-0.5">{users?.length ?? 0} admins</p>
        </div>
        {isSuperadmin && (
          <Button size="sm" onClick={() => setAddOpen(true)}><Plus className="w-4 h-4 mr-1" />Add Admin</Button>
        )}
      </div>

      {/* Search */}
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/25" />
        <input
          type="text"
          placeholder="Filter by email or role…"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className="w-full bg-white/[0.04] border border-white/10 rounded-lg pl-8 pr-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50"
        />
      </div>

      <div className="rounded-xl overflow-hidden" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        {isLoading ? (
          <div className="p-4 space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div>
        ) : !filtered.length ? (
          <p className="text-center text-white/30 text-sm py-12">{search ? "No matches." : "No admin users."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-white/30">
                  <th className="text-left px-4 py-3 font-medium">Email</th>
                  <th className="text-left px-4 py-3 font-medium">Role</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-left px-4 py-3 font-medium">Granted</th>
                  <th className="text-left px-4 py-3 font-medium">Last Modified</th>
                  {isSuperadmin && <th className="text-right px-4 py-3 font-medium">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {paginated.map((u) => {
                  const isMe = u.id === me.adminUserId;
                  return (
                    <tr key={u.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <div className="text-white/80 text-sm">{u.email}</div>
                        {isMe && <div className="text-[10px] text-violet-400">You</div>}
                      </td>
                      <td className="px-4 py-3">
                        {isSuperadmin && !isMe ? (
                          <div className="relative inline-block">
                            <select
                              className="appearance-none border border-white/10 rounded-lg px-2.5 py-1 text-xs text-white pr-6 focus:outline-none focus:border-violet-500/50 cursor-pointer"
                              style={{ background: "hsl(240 15% 9%)", colorScheme: "dark" }}
                              value={u.role}
                              onChange={(e) => handleRoleChange(u, e.target.value as AdminRole)}
                              disabled={roleChanging === u.id}
                            >
                              {ROLES.map(r => <option key={r} value={r} style={{ background: "hsl(240 15% 9%)" }}>{r}</option>)}
                            </select>
                            <ChevronDown className="absolute right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 text-white/30 pointer-events-none" />
                          </div>
                        ) : (
                          <RoleBadge role={u.role} />
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge active={u.isActive} activeLabel="Active" inactiveLabel="Revoked" />
                      </td>
                      <td className="px-4 py-3 text-xs text-white/35">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-xs text-white/30">
                        {new Date(u.updatedAt).toLocaleString()}
                      </td>
                      {isSuperadmin && (
                        <td className="px-4 py-3">
                          <div className="flex justify-end">
                            {!isMe && u.isActive && (
                              <button onClick={() => setDeactivating(u)} title="Revoke access"
                                className="p-1.5 rounded-lg text-white/30 hover:text-red-400 hover:bg-red-500/10 transition-colors">
                                <UserX className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} />
      </div>

      {/* Add admin dialog */}
      <Dialog open={addOpen} onOpenChange={(v) => { if (!v) setAddOpen(false); }}>
        <DialogContent className="max-w-sm bg-[hsl(240_15%_8%)] border-white/[0.12] text-white">
          <DialogHeader>
            <DialogTitle className="text-white">Add Admin User</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-1">
            <p className="text-xs text-white/50">Enter the email address of an existing active user.</p>
            <div>
              <label className="block text-xs text-white/50 mb-1">Email</label>
              <input type="email" placeholder="user@example.com"
                className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50"
                value={addEmail} onChange={(e) => setAddEmail(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") handleAdd(); }} />
            </div>
            <div>
              <label className="block text-xs text-white/50 mb-1">Role</label>
              <select className="w-full border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-violet-500/50"
                style={{ background: "hsl(240 15% 9%)", colorScheme: "dark" }}
                value={addRole} onChange={(e) => setAddRole(e.target.value as AdminRole)}>
                {ROLES.map(r => <option key={r} value={r} style={{ background: "hsl(240 15% 9%)" }}>{r}</option>)}
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setAddOpen(false)} disabled={addSaving} className="border-white/20 text-white/70">Cancel</Button>
            <Button size="sm" onClick={handleAdd} disabled={addSaving}>
              {addSaving && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deactivating}
        title={`Revoke admin access for ${deactivating?.email}?`}
        description="They will no longer be able to access the admin panel."
        confirmLabel="Revoke"
        loading={deactPending}
        onConfirm={handleDeactivate}
        onCancel={() => setDeactivating(null)}
      />
    </div>
  );
}
