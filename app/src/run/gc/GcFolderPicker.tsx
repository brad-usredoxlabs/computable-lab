import {useEffect,useRef,useState} from 'react'
import {apiClient} from '../../shared/api/client'
import {useCreationField} from '../../collections/useCreationField'
import './GcFolderPicker.css'

export type GcFolder={deviceId:string;directoryKey:string}
type Entry={name:string;path:string;isDirectory:boolean}
const pageSize=25
const isAcquisition=(name:string)=>/\.d$/i.test(name)
const folderKey=(folder:GcFolder)=>JSON.stringify([folder.deviceId,folder.directoryKey])

/** Browsing reads storage metadata; adding folders only changes the membership draft. */
export function GcFolderPicker({existing,onAdd,onClose,purpose='collection',single=false}:{purpose?:'collection'|'comparison'|'standard review';single?:boolean;existing:GcFolder[];onAdd:(folders:GcFolder[])=>void;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),generation=useRef(0)
 const [device,setDevice]=useCreationField('analysis','collectionDeviceId',''),[path,setPath]=useCreationField('analysis','collectionBrowsePath','')
 const [devices,setDevices]=useState<Array<{id:string;label:string;default?:boolean}>>([]),[devicesLoaded,setDevicesLoaded]=useState(false)
 const [entries,setEntries]=useState<Entry[]>([]),[selected,setSelected]=useState<GcFolder[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[hasBrowsed,setHasBrowsed]=useState(false)
 const [query,setQuery]=useState(''),[page,setPage]=useState(0),[folderPage,setFolderPage]=useState(0)
 const existingKeys=new Set(existing.map(folderKey)),selectedKeys=new Set(selected.map(folderKey))
 useEffect(()=>{
  const element=dialog.current!,opener=document.activeElement instanceof HTMLElement?document.activeElement:null
  if(typeof element.showModal==='function')element.showModal();else element.setAttribute('open','')
  return()=>{generation.current++;if(typeof element.close==='function')element.close();if(opener?.isConnected)opener.focus()}
 },[])
 useEffect(()=>{let live=true;void apiClient.listStorageDevices().then(result=>{if(!live)return;setDevices(result.devices);setDevicesLoaded(true);if(!device){const initial=result.devices.find(d=>d.default)??(result.devices.length===1?result.devices[0]:undefined);if(initial)setDevice(initial.id)}}).catch(cause=>{if(live){setDevicesLoaded(true);setError((cause as Error).message)}});return()=>{live=false}},[])
 const browse=async(target:string)=>{
  if(!device)return
  const request=++generation.current;setBusy(true);setError('')
  try{const result=await apiClient.browseStorage(device,target);if(request!==generation.current)return;setPath(result.path??target);setEntries(result.entries.filter(e=>e.isDirectory).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true})));setHasBrowsed(true);setQuery('');setPage(0);setFolderPage(0)}
  catch(cause){if(request===generation.current){setError((cause as Error).message);setEntries([]);setHasBrowsed(false)}}
  finally{if(request===generation.current)setBusy(false)}
 }
 // A device switch starts at its root; editing a path uses the explicit Browse action.
 useEffect(()=>{if(device)void browse(path)},[device])
 const resetBrowse=()=>{generation.current++;setBusy(false);setEntries([]);setHasBrowsed(false);setError('')}
 const needle=query.trim().toLocaleLowerCase(),filtered=entries.filter(e=>e.name.toLocaleLowerCase().includes(needle)),acquisitions=filtered.filter(e=>isAcquisition(e.name)),directories=filtered.filter(e=>!isAcquisition(e.name))
 const toggle=(folder:GcFolder,checked:boolean)=>setSelected(current=>checked?(single?[folder]:[...current,folder]):current.filter(f=>folderKey(f)!==folderKey(folder)))
 const add=(folders:GcFolder[])=>{const fresh=folders.filter(f=>!existingKeys.has(folderKey(f)));if(fresh.length){onAdd(fresh);onClose()}}
 const pagination=(count:number,current:number,change:(page:number)=>void,label:string)=>count>pageSize&&<nav className="gc-folder-picker__pagination" aria-label={label}><button type="button" disabled={busy||current===0} onClick={()=>change(current-1)}>Previous</button><span>{current*pageSize+1}–{Math.min(count,(current+1)*pageSize)} of {count}</span><button type="button" disabled={busy||(current+1)*pageSize>=count} onClick={()=>change(current+1)}>Next</button></nav>
 const currentFolder={deviceId:device,directoryKey:path.trim().replace(/\/$/,'')}
 return <dialog ref={dialog} className="gc-folder-picker" aria-labelledby="gc-folder-picker-title" onCancel={event=>{event.preventDefault();onClose()}}>
  <header className="gc-folder-picker__header"><h2 id="gc-folder-picker-title">Choose GC acquisition folders</h2><button type="button" onClick={onClose} aria-label="Close GC folder picker">Close</button></header>
  <p>Select {single?'one .D reference acquisition folder':'.D acquisition folders'} to add to this {purpose}.</p>
  <div className="gc-folder-picker__location">
   <label>Storage device<select aria-label="GC collection storage device" value={device} onChange={e=>{resetBrowse();setPath('');setDevice(e.target.value)}}><option value="">Choose a storage device</option>{devices.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
   <form onSubmit={event=>{event.preventDefault();void browse(path)}}><label>Folder path<input aria-label="GC collection folder path" value={path} onChange={e=>{resetBrowse();setPath(e.target.value)}}/></label><div className="gc-folder-picker__actions"><button type="submit" disabled={!device||busy}>Browse folders</button><button type="button" disabled={!device||!path||busy} onClick={()=>void browse(path.replace(/\/$/,'').split('/').slice(0,-1).join('/'))}>Up one folder</button>{isAcquisition(currentFolder.directoryKey)&&<button type="button" disabled={!device||busy||existingKeys.has(folderKey(currentFolder))} onClick={()=>add([currentFolder])}>Add this GC folder</button>}</div></form>
  </div>
  {devicesLoaded&&!devices.length&&<p>No storage devices are available.</p>}
  {error&&<p role="alert">{error}</p>}
  {busy&&<p role="status">Reading folders…</p>}
  {hasBrowsed&&<>
   <label>Filter this folder<input type="search" aria-label="Filter GC folders" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);setFolderPage(0)}}/></label>
   <section aria-label="GC acquisition folders" aria-busy={busy}>
    <h3>Acquisitions (.D) · {acquisitions.length}</h3>
    {!acquisitions.length&&<p>{query?'No acquisition folders match this filter.':'No .D acquisition folders here. Browse a folder below to look inside it.'}</p>}
    <ul className="gc-folder-picker__list">{acquisitions.slice(page*pageSize,(page+1)*pageSize).map(entry=>{const folder={deviceId:device,directoryKey:entry.path},key=folderKey(folder),added=existingKeys.has(key);return <li key={entry.path}><label className="gc-folder-picker__acquisition"><input type="checkbox" disabled={busy||added} checked={added||selectedKeys.has(key)} onChange={event=>toggle(folder,event.target.checked)}/><span>{entry.name}{added&&<small>Already in this {purpose}</small>}</span></label></li>})}</ul>
    {pagination(acquisitions.length,page,setPage,'Acquisition pages')}
   </section>
   {directories.length>0&&<details className="gc-folder-picker__directories"><summary>Browse other folders ({directories.length})</summary><p>These are storage folders. Browsing opens their contents.</p><ul className="gc-folder-picker__list">{directories.slice(folderPage*pageSize,(folderPage+1)*pageSize).map(entry=><li key={entry.path}><button type="button" disabled={busy} aria-label={'Browse into '+entry.name} onClick={()=>void browse(entry.path)}><span aria-hidden="true">📁 </span>{entry.name}<span aria-hidden="true"> ›</span></button></li>)}</ul>{pagination(directories.length,folderPage,setFolderPage,'Folder pages')}</details>}
  </>}
  <footer className="gc-folder-picker__footer"><span role="status">{selected.length} selected{selected.length>0?' across browsed folders':''}</span><div className="gc-folder-picker__actions"><button type="button" onClick={onClose}>Cancel</button><button type="button" disabled={busy||!selected.length} onClick={()=>add(selected)}>Add selected folders</button></div></footer>
 </dialog>
}
