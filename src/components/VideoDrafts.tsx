import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderOpen, Loader2, Plus, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { openDraft, saveDraft } from "@/lib/video-drafts";
import type { DraftContent } from "@/lib/video-draft";

export function VideoDrafts({ userId, content, working, onOpen }: {
  userId: string; content: DraftContent; working: boolean; onOpen: (content: DraftContent) => void;
}) {
  const client = useQueryClient();
  const key = ["video-drafts",userId];
  const list = useQuery({ queryKey:key, queryFn:async()=>{
    const {data,error}=await supabase.from("video_drafts").select("id,title,updated_at,revision").eq("user_id",userId).order("updated_at",{ascending:false});
    if(error) throw error;
    return data;
  }});
  const [current,setCurrent]=useState<{id:string;revision:number}|null>(null);
  const [title,setTitle]=useState("Untitled video");
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [failed,setFailed]=useState(false);
  const lock=useRef(false);
  const mounted=useRef(true);
  useEffect(()=>{ mounted.current=true; return ()=>{mounted.current=false;}; },[]);
  const snapshot=JSON.stringify({title,content});
  const lastSaved=useRef("");

  async function save(copy=false) {
    if(lock.current || working) return;
    lock.current=true; setBusy(true); setStatus("Saving draft…");
    try {
      const row=await saveDraft(userId,title,content,copy ? null : current);
      if(!mounted.current) return;
      setCurrent(row); lastSaved.current=snapshot; setFailed(false); setStatus("Saved to your account");
      await client.invalidateQueries({queryKey:key});
    } catch(error) {
      if(mounted.current) {setFailed(true); setStatus("Not saved — retry or save a copy"); toast.error(error instanceof Error ? error.message : "Couldn’t save your draft. Try again.");}
    } finally {lock.current=false; if(mounted.current) setBusy(false);}
  }
  useEffect(()=>{
    if(!current || busy || failed || working || snapshot===lastSaved.current) return;
    const timer=setTimeout(()=>{void save();},1500);
    return ()=>clearTimeout(timer);
  },[snapshot,current,busy,failed,working]);
  useEffect(()=>{
    if(!current || snapshot===lastSaved.current) return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[snapshot,current]);

  async function open(id:string, discard=false) {
    if(lock.current || working) return;
    if(!discard && current && snapshot!==lastSaved.current) {toast.error("Save your changes before opening another draft.");return;}
    lock.current=true; setBusy(true); setStatus("Opening draft…");
    try {
      const draft=await openDraft(userId,id);
      if(!mounted.current) return;
      lastSaved.current=JSON.stringify({title:draft.title,content:draft.content});
      setTitle(draft.title); setCurrent({id:draft.id,revision:draft.revision}); onOpen(draft.content); setFailed(false); setStatus("Draft opened");
    } catch(error){toast.error(error instanceof Error ? error.message : "Couldn’t open your draft.");setStatus("Couldn’t open draft");}
    finally{lock.current=false;setBusy(false);}
  }
  return <section aria-label="Video drafts" className="mt-6 border-y py-4">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="flex items-center gap-2 font-display text-lg font-semibold"><FolderOpen className="h-4 w-4 text-primary" />Video drafts</h2>
      {list.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
      {list.isError && <Button variant="ghost" size="sm" onClick={()=>list.refetch()}>Retry loading drafts</Button>}
      {!!list.data?.length && <Select value={current?.id ?? ""} disabled={busy||working} onValueChange={(id)=>{void open(id);}}>
        <SelectTrigger aria-label="Open video draft" className="w-full sm:w-64"><SelectValue placeholder="Open a saved draft" /></SelectTrigger>
        <SelectContent>{list.data.map(d=><SelectItem key={d.id} value={d.id}>{d.title}</SelectItem>)}</SelectContent>
      </Select>}
      <Input className="w-full sm:w-56" aria-label="Video draft title" value={title} maxLength={80} onChange={e=>setTitle(e.target.value)} disabled={busy||working} />
      <Button size="sm" disabled={busy||working||(!content.script.trim()&&!content.scenes.length)} onClick={()=>save()}>{busy?<Loader2 className="h-4 w-4 animate-spin" />:<Save className="h-4 w-4" />}Save draft</Button>
      {current && <Button size="sm" variant="outline" disabled={busy||working} onClick={()=>save(true)}><Plus className="h-4 w-4" />Save a copy</Button>}
      {current && failed && <Button size="sm" variant="outline" disabled={busy||working} onClick={()=>{
        if(window.confirm("Discard unsaved changes and open the latest saved draft?")) void open(current.id,true);
      }}>Open latest version</Button>}
    </div>
    <p role="status" className="mt-2 text-xs text-muted-foreground">{current && snapshot!==lastSaved.current && !busy && !failed ? "Changes waiting to save…" : status || "Save a draft to keep editing on your other devices."}</p>
  </section>;
}