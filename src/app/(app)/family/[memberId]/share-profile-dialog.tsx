"use client";

import { useEffect, useState } from "react";
import { Share2, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

type Share = { id: string; sharedWithEmail: string; role: "VIEWER" | "EDITOR"; isClaimable: boolean };

export function ShareProfileDialog({ memberId, memberName }: { memberId: string; memberName: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Share["role"]>("VIEWER");
  const [isClaimable, setIsClaimable] = useState(false);
  const [canClaim, setCanClaim] = useState(false);
  const [shares, setShares] = useState<Share[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = `/api/members/${encodeURIComponent(memberId)}/share`;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setCanClaim(false);
    setIsClaimable(false);
    setError("");
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Couldn't load sharing settings.");
        if (!controller.signal.aborted) {
          setShares(result.shares);
          setCanClaim(result.canClaim);
        }
      })
      .catch((error) => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [endpoint, open]);

  async function updateProfileAccess(method: "POST" | "DELETE", address: string, settings?: Pick<Share, "role" | "isClaimable">) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sharedWithEmail: address, ...settings }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn't update sharing.");
      if (method === "POST") {
        const share: Share = result.share;
        setShares((current) => current.some((item) => item.id === share.id)
          ? current.map((item) => item.id === share.id ? share : item)
          : [...current, share]);
        toast.success("Profile sharing updated");
      } else {
        setShares((current) => current.filter((item) => item.sharedWithEmail !== address));
        toast.success("Profile access revoked");
      }
      return true;
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn't update sharing.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button className="flex-1 rounded-full bg-white text-foreground hover:bg-white/90" />}>
        <Share2 className="h-4 w-4" /> Share Profile
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Share {memberName}&apos;s profile</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">Grant access to this profile using the Gmail address your family member signs in with.</p>
        <form className="space-y-3" onSubmit={async (event) => {
          event.preventDefault();
          if (await updateProfileAccess("POST", email, { role, isClaimable: canClaim && isClaimable })) {
            setEmail("");
            setIsClaimable(false);
          }
        }}>
          <div className="space-y-1.5">
            <Label htmlFor="share-email">Gmail address</Label>
            <Input id="share-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@gmail.com" required disabled={busy} />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium mb-1">Access level</legend>
            {([ ["VIEWER", "Viewer", "View reports, trends and saved AI insights."], ["EDITOR", "Co-Manager", "View and save reports, edit records and generate AI insights."] ] as const).map(([value, label, description]) => (
              <label key={value} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer ${role === value ? "border-primary bg-primary/5" : "border-border"}`}>
                <input type="radio" name="profile-role" value={value} checked={role === value} onChange={() => setRole(value)} className="mt-1 accent-primary" disabled={busy} />
                <span><span className="block text-sm font-semibold">{label}</span><span className="block text-xs text-muted-foreground">{description}</span></span>
              </label>
            ))}
          </fieldset>
          {canClaim && (
            <label className="flex items-start gap-3 rounded-xl border p-3 cursor-pointer">
              <input type="checkbox" checked={isClaimable} onChange={(event) => setIsClaimable(event.target.checked)} className="mt-1 accent-primary" disabled={busy || loading} />
              <span>
                <span className="block text-sm font-semibold">This is their own profile (Allow them to claim)</span>
                <span className="block text-xs text-muted-foreground">They can make this their profile when they sign in. You will keep Co-Manager access.</span>
              </span>
            </label>
          )}
          <Button type="submit" className="w-full" disabled={busy || loading || !email.trim()}><UserPlus className="h-4 w-4" /> {busy ? "Saving…" : "Grant access"}</Button>
        </form>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="border-t pt-4 space-y-2">
          <h3 className="font-semibold text-sm">People with access</h3>
          {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : shares.length === 0 ? <p className="text-sm text-muted-foreground">No shared access yet.</p> : shares.map((share) => (
            <div key={share.id} className="space-y-2 rounded-xl border p-3">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="break-all text-sm font-medium">{share.sharedWithEmail}</p>
                  <p className="text-xs text-muted-foreground">{share.role === "EDITOR" ? "Co-Manager" : "Viewer"}</p>
                </div>
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => updateProfileAccess("DELETE", share.sharedWithEmail)} aria-label={`Revoke access for ${share.sharedWithEmail}`}><X className="h-4 w-4" /> Revoke</Button>
              </div>
              {canClaim && (
                <label className="flex items-start gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={share.isClaimable} onChange={(event) => void updateProfileAccess("POST", share.sharedWithEmail, { role: share.role, isClaimable: event.target.checked })} className="mt-1 accent-primary" disabled={busy} />
                  This is their own profile (Allow them to claim)
                </label>
              )}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
