const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const money=value=>new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(Number(value)||0);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function financePage(request,env,url) {
  if (!env.authorizeAdmin(request)) return new Response(null,{status:303,headers:{Location:'/admin/login','Cache-Control':'no-store'}});
  if (request.method === 'POST') {
    if (request.headers.get('origin') !== url.origin) return new Response('Invalid origin.',{status:403});
    const body=await request.formData();
    const action=String(body.get('action')||'');
    if (action==='delete') {
      const id=String(body.get('id')||'');
      if (!uuid.test(id)) return new Response('Transaksi tidak valid.',{status:400});
      await env.DB.prepare('DELETE FROM finance_adjustments WHERE id = ?').bind(id).run();
      return new Response(null,{status:303,headers:{Location:'/admin/finance?saved=deleted'}});
    }
    if (action!=='add') return new Response('Aksi tidak valid.',{status:400});
    const kind=String(body.get('kind')||'');
    const description=String(body.get('description')||'').trim();
    const amount=Number(String(body.get('amount')||'').replace(/[^0-9]/g,''));
    if (!['income','expense'].includes(kind)||!description||description.length>160||!Number.isSafeInteger(amount)||amount<1||amount>100000000000) return new Response('Isi jenis, keterangan, dan nominal yang valid.',{status:400});
    await env.DB.prepare('INSERT INTO finance_adjustments (id,kind,description,amount) VALUES (?,?,?,?)').bind(crypto.randomUUID(),kind,description,amount).run();
    return new Response(null,{status:303,headers:{Location:'/admin/finance?saved=added'}});
  }
  if (request.method!=='GET') return new Response(null,{status:405});
  const page=Math.min(100000,Math.max(0,Math.trunc(Number(url.searchParams.get('page'))||0)));
  const summary=await env.DB.prepare(`SELECT
    COUNT(*) FILTER (WHERE status='verified') AS verified,
    COUNT(*) FILTER (WHERE status='pending') AS pending,
    COUNT(*) FILTER (WHERE status='rejected') AS rejected,
    COALESCE((SELECT json_agg(r) FROM (SELECT id,team,created_at FROM team_registrations WHERE status='verified' ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET ? ) r),'[]'::json) AS teams,
    COALESCE((SELECT SUM(amount) FROM finance_adjustments WHERE kind='income'),0) AS manual_income,
    COALESCE((SELECT SUM(amount) FROM finance_adjustments WHERE kind='expense'),0) AS expenses,
    COALESCE((SELECT json_agg(a) FROM (SELECT id,kind,description,amount,created_at FROM finance_adjustments ORDER BY created_at DESC,id DESC LIMIT 100) a),'[]'::json) AS adjustments
    FROM team_registrations`).bind(page*50).first();
  const count=Number(summary.verified||0), verifiedIncome=count*50000, manualIncome=Number(summary.manual_income||0), expenses=Number(summary.expenses||0), balance=verifiedIncome+manualIncome-expenses;
  const teams=Array.isArray(summary.teams)?summary.teams:[], adjustments=Array.isArray(summary.adjustments)?summary.adjustments:[];
  const rows=teams.map((team,index)=>'<tr><td>'+(page*50+index+1)+'</td><td><strong>'+escapeHtml(team.team)+'</strong><small>'+escapeHtml(team.id)+'</small></td><td>'+money(50000)+'</td><td><span class="status status-verified">Terverifikasi</span></td></tr>').join('');
  const adjustmentRows=adjustments.map(item=>'<tr><td><span class="finance-kind finance-'+item.kind+'">'+(item.kind==='expense'?'Pengeluaran':'Pemasukan lain')+'</span></td><td>'+escapeHtml(item.description)+'</td><td class="finance-amount '+(item.kind==='expense'?'expense':'income')+'">'+(item.kind==='expense'?'− ':'+ ')+money(item.amount)+'</td><td><small>'+escapeHtml(item.created_at)+'</small></td><td><form method="post" onsubmit="return confirm(\'Hapus transaksi ini?\')"><input type="hidden" name="action" value="delete"><input type="hidden" name="id" value="'+escapeHtml(item.id)+'"><button class="subtle-danger">Hapus</button></form></td></tr>').join('');
  const html='<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Keuangan | Jejama CTF</title><link rel="stylesheet" href="/admin-theme.css"><main>'+
    '<nav class="admin-nav" aria-label="Navigasi admin"><a class="admin-brand" href="/admin"><img src="/assets/logo.webp" width="36" height="36" alt="">Jejama CTF</a><a href="/admin">Pendaftaran</a><a href="/admin/finance" aria-current="page">Keuangan</a><a href="/admin/content">Konten Situs</a><a class="view-site" href="/">Lihat situs ↗</a><form method="post" action="/admin/logout"><button>Keluar</button></form></nav>'+ 
    '<header class="page-heading"><h1>Keuangan Pendaftaran</h1><p class="muted">Pantau pemasukan terverifikasi, catat pengeluaran, dan lihat saldo kegiatan tanpa mengubah data pendaftaran.</p></header>'+ 
    (url.searchParams.get('saved')==='added'?'<p class="notice" role="status">Transaksi berhasil ditambahkan.</p>':url.searchParams.get('saved')==='deleted'?'<p class="notice" role="status">Transaksi berhasil dihapus.</p>':'')+
    '<section class="finance-summary" aria-label="Ringkasan keuangan"><article><p>Tim terverifikasi</p><strong>'+count+'</strong></article><article><p>Pemasukan pendaftaran</p><strong>'+money(verifiedIncome)+'</strong></article><article><p>Pemasukan lain</p><strong>'+money(manualIncome)+'</strong></article><article><p>Total pengeluaran</p><strong class="finance-total-expense">'+money(expenses)+'</strong></article><article class="finance-balance"><p>Saldo saat ini</p><strong>'+money(balance)+'</strong></article><article><p>Menunggu pemeriksaan</p><strong>'+Number(summary.pending||0)+'</strong></article><article><p>Ditolak</p><strong>'+Number(summary.rejected||0)+'</strong></article></section>'+ 
    '<section class="workspace-card"><h2>Tambah transaksi</h2><p class="muted">Gunakan pengeluaran untuk mengurangi saldo. Pemasukan lain dipisahkan dari biaya pendaftaran.</p><form method="post" class="finance-form"><input type="hidden" name="action" value="add"><label>Jenis<select name="kind" required><option value="expense">Pengeluaran</option><option value="income">Pemasukan lain</option></select></label><label>Keterangan<input name="description" maxlength="160" required placeholder="Contoh: Sewa tempat final"></label><label>Nominal (Rp)<input name="amount" inputmode="numeric" pattern="[0-9.]+" required placeholder="500000"></label><button>Tambah transaksi</button></form></section>'+ 
    '<section class="workspace-card"><h2>Mutasi manual</h2><div class="finance-table"><table><thead><tr><th>Jenis</th><th>Keterangan</th><th>Nominal</th><th>Dicatat</th><th>Aksi</th></tr></thead><tbody>'+(adjustmentRows||'<tr><td colspan="5">Belum ada transaksi manual.</td></tr>')+'</tbody></table></div></section>'+ 
    '<section class="workspace-card"><h2>Rincian tim terverifikasi</h2><p class="muted">Biaya Rp50.000 per tim. Setiap tim dihitung sekali, termasuk saat email dikirim ulang. Rekap ini perlu dicocokkan dengan mutasi rekening.</p><div class="finance-table"><table><thead><tr><th>No.</th><th>Tim / kode pendaftaran</th><th>Nominal</th><th>Status</th></tr></thead><tbody>'+(rows||'<tr><td colspan="4">Belum ada tim terverifikasi di halaman ini.</td></tr>')+'</tbody></table></div><nav aria-label="Halaman rekap">'+(page?'<a href="?page='+(page-1)+'">Sebelumnya</a>':'')+((page+1)*50<count?'<a href="?page='+(page+1)+'">Berikutnya</a>':'')+'</nav></section></main></html>';
  return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
}
