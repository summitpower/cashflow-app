import { Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import * as db from "@/lib/supabase";
import type { DbNote } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

function todayStr() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
}

function formatDate(dateStr: string) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-AU", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
}

function groupByDate(notes: DbNote[]): Map<string, DbNote[]> {
  const map = new Map<string, DbNote[]>();
  for (const note of notes) {
    const existing = map.get(note.date) ?? [];
    existing.push(note);
    map.set(note.date, existing);
  }
  for (const [date, group] of map) {
    map.set(date, group.sort((a, b) => a.created_at - b.created_at));
  }
  return map;
}

interface NoteDialogProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  existing?: DbNote;
}

function NoteDialog({ open, onClose, onSaved, existing }: NoteDialogProps) {
  const [date, setDate] = useState(existing?.date ?? todayStr());
  const [content, setContent] = useState(existing?.content ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDate(existing?.date ?? todayStr());
      setContent(existing?.content ?? "");
    }
  }, [open, existing]);

  async function handleSave() {
    if (!content.trim()) return;
    setSaving(true);
    try {
      if (existing) {
        await db.updateNote({ id: existing.id, content: content.trim() });
      } else {
        await db.addNote({ date, content: content.trim() });
      }
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit Note" : "Add Note"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Date</Label>
            <Input type="date" value={date} onChange={e => setDate(e.target.value)} disabled={!!existing} />
          </div>
          <div className="space-y-1.5">
            <Label>Note</Label>
            <Textarea
              placeholder="e.g. Phoned UGL today, left a message"
              value={content}
              onChange={e => setContent(e.target.value)}
              rows={4}
              className="resize-none"
              autoFocus
              onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleSave(); }}
            />
            <p className="text-xs text-muted-foreground">Tip: ⌘+Enter to save</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !content.trim()}>
            {saving ? "Saving…" : existing ? "Save Changes" : "Add Note"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NotesPage() {
  const [notes, setNotes] = useState<DbNote[] | undefined>(undefined);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<DbNote | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    setNotes(await db.getAllNotes());
  }, []);

  useEffect(() => { load(); }, [load]);

  const grouped = notes ? groupByDate(notes) : new Map<string, DbNote[]>();
  const sortedDates = Array.from(grouped.keys()).sort((a, b) => b.localeCompare(a));

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Notes</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Dated log — calls, follow-ups, reminders</p>
        </div>
        <Button onClick={() => setShowAdd(true)}>
          <Plus className="size-4 mr-1.5" />Add Note
        </Button>
      </div>

      {notes === undefined && <p className="text-muted-foreground text-sm">Loading…</p>}
      {notes !== undefined && notes.length === 0 && (
        <div className="rounded-lg border border-dashed p-12 text-center">
          <p className="text-muted-foreground text-sm">No notes yet — add your first one!</p>
        </div>
      )}

      {sortedDates.map(date => {
        const dayNotes = grouped.get(date)!;
        return (
          <div key={date} className="space-y-2">
            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-border" />
              <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">
                {formatDate(date)}
              </span>
              <div className="h-px flex-1 bg-border" />
            </div>
            <div className="space-y-2">
              {dayNotes.map(note => (
                <div
                  key={note.id}
                  className="group flex items-start gap-3 rounded-lg border bg-card px-4 py-3 hover:bg-accent/30 transition-colors"
                >
                  <p className="flex-1 text-sm whitespace-pre-wrap leading-relaxed">{note.content}</p>
                  <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 mt-0.5">
                    <button
                      onClick={() => setEditing(note)}
                      className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    {confirmDelete === note.id ? (
                      <span className="flex items-center gap-1 text-xs">
                        <button
                          onClick={async () => { await db.deleteNote(note.id); setConfirmDelete(null); await load(); }}
                          className="text-destructive hover:underline"
                        >Delete?</button>
                        <button onClick={() => setConfirmDelete(null)} className="text-muted-foreground hover:underline">Cancel</button>
                      </span>
                    ) : (
                      <button
                        onClick={() => setConfirmDelete(note.id)}
                        className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-destructive transition-colors"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}

      <NoteDialog open={showAdd} onClose={() => setShowAdd(false)} onSaved={load} />
      {editing && (
        <NoteDialog open={!!editing} onClose={() => setEditing(undefined)} onSaved={load} existing={editing} />
      )}
    </div>
  );
}
