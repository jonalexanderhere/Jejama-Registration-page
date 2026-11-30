const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const money=value=>new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(value);
export async function financePage(request,env,url) {
  if (!env.authorizeAdmin(request)) return new Response(null,{status:303,headers:{Location:'/admin/login','Cache-Control':'no-store'}});
  if(request.method!=='GET')return new Response(null,{status:405});
  const page=Math.min(100000,Math.max(0,Math.trunc(Number(url.searchParams.get('page'))||0)));
  const summary=await env.DB.prepare(`SELECT
    COUNT(*) FILTER (WHERE status='verified') AS verified,
    COUNT(*) FILTER (WHERE status='pending') AS pending,
    COUNT(*) FILTER (WHERE status='rejected') AS rejected,
    COALESCE((SELECT json_agg(r) FROM (
      SELECT id,team,created_at FROM team_registrations WHERE status='verified'
      ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET ?
    ) r),'[]'::json) AS teams
    FROM team_registrations`).bind(page*50).first();
  const count=Number(summary.verified);
  const rows=summary.teams.map((team,index)=>'<tr><td>'+ (page*50+index+1)+'</td><td><strong>'+escapeHtml(team.team)+'</strong><small>'+escapeHtml(team.id)+'</small></td><td>'+money(50000)+'</td><td><span class="status status-verified">Terverifikasi</span></td></tr>').join('');
  const html='<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Keuangan | Jejama CTF</title><link rel="stylesheet" href="/admin-theme.css"><main>'+
    '<nav class="admin-nav" aria-label="Navigasi admin"><a class="admin-brand" href="/admin"><img src="/assets/logo.webp" width="36" height="36" alt="">Jejama CTF</a><a href="/admin">Pendaftaran</a><a href="/admin/finance" aria-current="page">Keuangan</a><a href="/admin/content">Konten Situs</a><a class="view-site" href="/">Lihat situs ↗</a><form method="post" action="/admin/logout"><button>Keluar</button></form></nav>'+
    '<header class="page-heading"><h1>Keuangan Pendaftaran</h1><p class="muted">Rekap pembayaran berdasarkan tim yang sudah diverifikasi panitia.</p></header>'+
    '<section class="finance-summary" aria-label="Ringkasan keuangan"><article><p>Tim terverifikasi</p><strong>'+count+'</strong></article><article><p>Total pembayaran terverifikasi</p><strong>'+money(count*50000)+'</strong></article><article><p>Menunggu pemeriksaan</p><strong>'+Number(summary.pending)+'</strong></article><article><p>Ditolak</p><strong>'+Number(summary.rejected)+'</strong></article></section>'+
    '<section class="workspace-card"><h2>Rincian tim terverifikasi</h2><p class="muted">Biaya Rp50.000 per tim. Setiap tim dihitung sekali, termasuk saat email dikirim ulang. Rekap ini perlu dicocokkan dengan mutasi rekening.</p><div class="finance-table"><table><thead><tr><th>No.</th><th>Tim / kode pendaftaran</th><th>Nominal</th><th>Status</th></tr></thead><tbody>'+
    (rows||'<tr><td colspan="4">Belum ada tim terverifikasi di halaman ini.</td></tr>')+'</tbody></table></div><nav aria-label="Halaman rekap">'+
    (page?'<a href="?page='+(page-1)+'">Sebelumnya</a>':'')+
    ((page+1)*50<count?'<a href="?page='+(page+1)+'">Berikutnya</a>':'')+'</nav></section></main></html>';
  return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
}
