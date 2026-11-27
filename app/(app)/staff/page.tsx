"use client";

import { useState } from "react";
import { Edit3, FileSpreadsheet, ShieldCheck, UserCheck, UserX } from "lucide-react";
import { ManagerGuard } from "@/components/auth-gate";
import { usePharmacy } from "@/components/firebase-provider";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { FIELD_LIMITS, UserProfile, UserRole } from "@/lib/pharmacy-types";
import {
  Button,
  Card,
  DialogModal,
  EmptyState,
  Input,
  PageHeader,
  Select,
  StatusText,
  Table,
  Td,
  Th,
} from "@/components/ui";

function StaffView() {
  const { isAuthorized, profile, staff, updateStaffMember, recordCsvExport } =
    usePharmacy();
  const [editing, setEditing] = useState<UserProfile | null>(null);
  const [pfno, setPfno] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [role, setRole] = useState<UserRole>("PHARMACIST");
  const [phone, setPhone] = useState("");
  const [active, setActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const selfUid = profile?.uid;

  function openEdit(member: UserProfile) {
    setEditing(member);
    setPfno(member.pfno);
    setFirstName(member.firstName);
    setLastName(member.lastName);
    setRole(member.role);
    setPhone(member.phone || "");
    setActive(member.active);
    setError(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized || !editing) return;
    if (editing.uid === selfUid && (!active || role !== "MANAGER")) {
      setError("You cannot demote or deactivate your own active Manager account.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      await updateStaffMember(editing.uid, {
        pfno,
        firstName,
        lastName,
        role,
        phone,
        active,
      });
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update staff member.");
    } finally {
      setPending(false);
    }
  }

  async function quickToggleActive(member: UserProfile) {
    if (!isAuthorized || member.uid === selfUid) return;
    setPending(true);
    try {
      await updateStaffMember(member.uid, {
        pfno: member.pfno,
        firstName: member.firstName,
        lastName: member.lastName,
        role: member.role,
        phone: member.phone,
        active: !member.active,
      });
    } finally {
      setPending(false);
    }
  }

  async function handleExportCsv() {
    const headers = [
      "pfno",
      "firstName",
      "lastName",
      "email",
      "role",
      "phone",
      "active",
    ];
    const rows = staff.map((u) => [
      u.pfno,
      u.firstName,
      u.lastName,
      u.email,
      u.role,
      u.phone || "",
      u.active ? "ACTIVE" : "DISABLED",
    ]);
    const csv = buildCsv(headers, rows);
    downloadCsv(
      `raone-suwa-seva-staff-${new Date().toISOString().slice(0, 10)}.csv`,
      csv,
    );
    await recordCsvExport("Staff Roster", staff.length);
  }

  return (
    <>
      <PageHeader
        title="Staff & Access Control"
        subtitle="Role-based access governance backed by Firestore security rules"
        action={
          <Button
            type="button"
            variant="secondary"
            disabled={staff.length === 0}
            onClick={() => void handleExportCsv()}
          >
            <FileSpreadsheet className="h-4 w-4" />
            Export CSV
          </Button>
        }
      />

      <Card className="mb-6 border-brand-400/35 bg-brand-600/15 p-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-brand-300" />
          <div className="text-xs leading-relaxed text-sky-100/85">
            <p className="font-semibold text-sky-50">
              Zero-Trust Staff Onboarding
            </p>
            <p className="mt-0.5">
              Ask new pharmacists to sign in once at <span className="font-mono text-brand-300">/login</span> using
              Google SSO or a verified Email &amp; Password. Their profile appears here
              automatically as <span className="font-medium text-white">Pending</span> until a Manager
              assigns their Staff No. (PFNO), role, and activates their access.
            </p>
          </div>
        </div>
      </Card>

      <Card>
        {staff.length === 0 ? (
          <EmptyState message="No staff profiles registered in suwaseva-db yet." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Staff Member</Th>
                <Th>Staff No.</Th>
                <Th>Role</Th>
                <Th>Status</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {staff.map((u) => {
                const isSelf = u.uid === selfUid;
                return (
                  <tr key={u.uid} className="hover:bg-[#0b254b]/60">
                    <Td>
                      <p className="font-medium text-sky-50">
                        {u.firstName} {u.lastName}
                        {isSelf && (
                          <span className="ml-2 font-mono text-[11px] text-brand-300">
                            (you)
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-sky-300/70">
                        {u.email}
                        {u.phone ? ` · ${u.phone}` : ""}
                      </p>
                    </Td>
                    <Td className="font-mono text-xs">{u.pfno}</Td>
                    <Td>
                      <StatusText tone={u.role === "MANAGER" ? "success" : "neutral"}>
                        {u.role === "MANAGER" ? "Manager" : "Pharmacist"}
                      </StatusText>
                    </Td>
                    <Td>
                      <StatusText tone={u.active ? "success" : "warning"}>
                        {u.active ? "Active" : "Pending / Disabled"}
                      </StatusText>
                    </Td>
                    <Td className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-300 hover:bg-brand-600/20"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => void quickToggleActive(u)}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                              u.active
                                ? "text-amber-300 hover:bg-amber-500/15"
                                : "text-brand-300 hover:bg-brand-600/20"
                            }`}
                          >
                            {u.active ? (
                              <>
                                <UserX className="h-3.5 w-3.5" />
                                Disable
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3.5 w-3.5" />
                                Activate
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      <DialogModal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Edit Staff Profile & Role"
      >
        {editing && (
          <form onSubmit={handleSave} className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="First name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                maxLength={FIELD_LIMITS.firstNameMax}
                required
              />
              <Input
                label="Last name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                maxLength={FIELD_LIMITS.lastNameMax}
                required
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Staff No. (PFNO)"
                value={pfno}
                onChange={(e) => setPfno(e.target.value)}
                maxLength={FIELD_LIMITS.pfnoMax}
                required
              />
              <Select
                label="System Role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                disabled={editing.uid === selfUid}
              >
                <option value="PHARMACIST">Pharmacist</option>
                <option value="MANAGER">Manager</option>
              </Select>
            </div>

            <Input
              label="Phone (optional)"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={FIELD_LIMITS.phoneMax}
            />

            <label className="flex items-center gap-2 text-xs font-medium text-sky-200/85">
              <input
                type="checkbox"
                checked={active}
                disabled={editing.uid === selfUid}
                onChange={(e) => setActive(e.target.checked)}
                className="rounded border-[#1a4885]"
              />
              Account active (permits clinical &amp; POS access)
            </label>

            {error && (
              <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                {error}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setEditing(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving..." : "Save Staff Profile"}
              </Button>
            </div>
          </form>
        )}
      </DialogModal>
    </>
  );
}

export default function StaffPage() {
  return (
    <ManagerGuard>
      <StaffView />
    </ManagerGuard>
  );
}
