// Thermo category pages embed the listing in JSON before rendering its links.
// Only accept product paths from the same public catalog. Ignore other links.
export function catalogChoices(html:string) {
  const choices=new Map<string,{url:string;title:string;catalog:string}>();
  for(const match of html.matchAll(/"title"\s*:\s*("(?:[^"\\]|\\.){1,600}")\s*,\s*"titleUrl"\s*:\s*"\/order\/catalog\/product\/([\w.-]{1,80})"/gu)){
    const catalog=match[2]!;
    if(!/^[a-z0-9]/iu.test(catalog))continue;
    try {
      const title=String(JSON.parse(match[1]!)).replaceAll('&trade;','™').replaceAll('&reg;','®').replaceAll('&amp;','&').replace(/<[^>]*>/gu,'').trim();
      if(title)choices.set(catalog,{title,catalog,url:'https://www.thermofisher.com/order/catalog/product/'+catalog});
    } catch { continue; }
    if(choices.size>=100)break;
  }
  return [...choices.values()];
}
