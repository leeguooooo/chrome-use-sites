/* @meta
{
 "name":"ke/ershoufang",
 "description":"贝壳二手房，按区域、总价和户型核对第一页结果",
 "domain":"ke.com",
 "readOnly":true,
 "world":"isolated",
 "args":{
   "city":{"description":"City code (default bj)"},
   "district":{"description":"District path slug"},
   "min-price":{"description":"Minimum total in ten thousand CNY"},
   "max-price":{"description":"Maximum total in ten thousand CNY"},
   "rooms":{"description":"Bedroom count (1 to 5)"},
   "limit":{"description":"Maximum rows (1 to 100)"}
 },
 "example":"chrome-use site ke/ershoufang --city dl --district ganjingzi --min-price 20 --max-price 30"
}
*/
async function(args = {}) {
  const city = args.city ?? 'bj'
  const district = args.district ?? ''
  if (!/^[a-z][a-z0-9]{1,15}$/.test(city) || !/^[a-z0-9-]{0,64}$/.test(district)) throw Error('Invalid Ke city or district')
  const origin = 'https://' + city + '.ke.com'
  if (location.origin !== origin) throw Error('Open ' + origin + '/ershoufang/ and retry with the same city')
  const integer = (key, min, max) => {
    if (args[key] == null) return null
    const n = Number(args[key])
    if (!/^\d+$/.test(String(args[key])) || !Number.isSafeInteger(n) || n < min || n > max) throw Error('Invalid ' + key)
    return n
  }
  const min = integer('min-price', 0, Number.MAX_SAFE_INTEGER)
  const max = integer('max-price', 0, Number.MAX_SAFE_INTEGER)
  const rooms = integer('rooms', 1, 5)
  const limit = integer('limit', 1, 100) ?? 20
  if (min != null && max != null && min > max) throw Error('Minimum price exceeds maximum')
  const base = '/ershoufang/' + (district ? district + '/' : '')
  const filter = (rooms ? 'l' + rooms : '') + (min != null ? 'bp' + min : '') + (max != null ? 'ep' + max : '')
  const url = origin + base + (filter ? filter + '/' : '')
  const res = await fetch(url, { credentials:'same-origin', redirect:'follow' })
  if (!res.ok) throw Error('Ke HTTP ' + res.status)
  const final = new URL(res.url)
  if (final.origin !== origin || !final.pathname.startsWith(base)) throw Error('Ke redirected away from the selected city or district')
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html')
  const cards = [...doc.querySelectorAll('.sellListContent li.clear')]
  if (!cards.length) throw Error('No recognizable Ke cards. Check the selected filters and page in Chrome.')
  const districtPath = el => {
    const href = el.getAttribute('href')
    if (!href) return false
    const u = new URL(href, origin)
    return u.origin === origin && u.pathname.startsWith(base)
  }
  const selected = district && [...doc.querySelectorAll('[data-role="ershoufang"] .selected[href], [data-role="ershoufang"] .selected a, .position .selected[href], .position .selected a')].some(districtPath)
  const out = []
  let verified = 0
  for (const card of cards) {
    const text = selector => card.querySelector(selector)?.textContent?.trim() || ''
    const a = card.querySelector('.title a')
    if (!a?.getAttribute('href')) continue
    const link = new URL(a.getAttribute('href'), origin)
    if (link.origin !== origin || !link.pathname.startsWith('/ershoufang/')) continue
    const links = [...card.querySelectorAll('.positionInfo a, .flood a')].filter(el => (el.getAttribute('href') || '').includes('/ershoufang/'))
    if (district && !(links.length ? links.some(districtPath) : selected)) continue
    const price = text('.totalPrice span').replace(/[,，\s]/g, '').replace(/万$/, '')
    const info = text('.houseInfo')
    const layout = info.match(/(\d+)室(?:\d+厅)?/)
    if (rooms && !layout) continue
    if ((min != null || max != null) && !/^\d+(\.\d+)?$/.test(price)) continue
    verified++
    if ((min != null && +price < min) || (max != null && +price > max) || (rooms && +layout[1] !== rooms)) continue
    out.push({title:a.textContent.trim(), community:text('.positionInfo a'), layout:layout?.[0] || '',
      area:info.match(/[\d.]+\s*(?:平米|㎡)/)?.[0] || '', direction:info.split('|').map(x=>x.trim()).find(x=>/^[东南西北 ]+$/.test(x)) || '',
      total_price:price ? price+'万' : '', unit_price:text('.unitPrice span'), url:link.href})
    if (out.length === limit) break
  }
  if (!verified) throw Error('Ke did not provide enough evidence to verify the requested filters')
  return out
}
