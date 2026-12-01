/** Validate the actual submit payload, not a toast or an unrelated preview. */
export function kuaishouSubmitFields(body:string): {coverKey?:string;coverType?:number;caption?:string} | undefined {
  let value:any;
  try { value=JSON.parse(body); } catch { value=Object.fromEntries(new URLSearchParams(body)); }
  // Official PC submit uses top-level fields. Unknown shapes fail closed.
  if(!value || typeof value!=='object' || Array.isArray(value))return undefined;
  return {coverKey:typeof value.coverKey==='string'?value.coverKey:undefined,coverType:Number(value.coverType),caption:typeof value.caption==='string'?value.caption:undefined};
}
export function kuaishouCoverRequestError(body:string,expectedKey:string) {
  const fields=kuaishouSubmitFields(body);
  return expectedKey && fields?.coverKey===expectedKey && fields.coverType===2 ? '' : '快手提交的封面与已确认的自选封面不一致，已拦截，视频尚未提交';
}
