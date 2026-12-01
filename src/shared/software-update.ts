export interface SoftwareUpdate {
  current:string;
  phase:'idle'|'checking'|'current'|'available'|'downloading'|'ready'|'installing'|'error';
  version?:string; notes?:string; percent?:number; message?:string;
}
export type UpdateAction='check'|'download'|'install';
