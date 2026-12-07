const dialog = document.querySelector('#registration-dialog');
const form = document.querySelector('#registration');
const feedback = document.querySelector('#feedback');
const submit = form.querySelector('button[type=submit]');
const maxProofSize = 5 * 1024 * 1024;
let opener;
let retryId;

for (const trigger of document.querySelectorAll('.register-trigger')) {
  trigger.addEventListener('click', () => {
    opener = trigger;
    dialog.showModal();
  });
}
document.querySelector('#close-registration').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => opener?.focus());
form.addEventListener('input', () => { retryId = undefined; });

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const proof = data.get('proof');
  if (!proof.size || proof.size > maxProofSize || !['image/jpeg', 'image/png', 'application/pdf'].includes(proof.type)) {
    feedback.textContent = 'Unggah satu JPEG, PNG, atau PDF maksimal 5 MB.';
    return;
  }
  for (const kind of ['identity','social']) {
    const file = data.get(kind);
    if (!file?.size || file.size > maxProofSize || file.type !== 'application/pdf') {
      feedback.textContent = 'Unggah PDF identitas seluruh anggota dan bukti media sosial, masing-masing maksimal 5 MB.';
      return;
    }
  }
  const submissionId = retryId ??= crypto.randomUUID();
  data.set('submissionId', submissionId);
  delete feedback.dataset.state;
  submit.disabled = true;
  feedback.textContent = 'Mengirim pendaftaran…';
  try {
    if (globalThis.uploadJejamaProof) {
      feedback.textContent = 'Mengunggah bukti pembayaran dan dokumen…';
      const uploads = [
        globalThis.uploadJejamaProof(proof, submissionId, 'proof'),
        globalThis.uploadJejamaProof(data.get('identity'), submissionId, 'identity'),
        globalThis.uploadJejamaProof(data.get('social'), submissionId, 'social'),
      ];
      await Promise.all(uploads);
      data.delete('proof');
      data.delete('identity');
      data.delete('social');
    }
    feedback.textContent = 'Menyimpan pendaftaran…';
    const response = await fetch(form.action, {method: 'POST', body: data});
    const result = await response.json();
    if (response.ok) {
      feedback.dataset.state = 'success';
      feedback.tabIndex = -1;
      feedback.textContent = 'Pendaftaran telah terkirim!\nKode pendaftaran: ' + result.id + '\nDokumen diterima dan menunggu verifikasi panitia. Email konfirmasi akan dikirim ke ketua setelah verifikasi.';
      feedback.scrollIntoView({block:'nearest'});
      feedback.focus();
      form.reset();
      retryId = undefined;
    } else {
      feedback.textContent = result.error || 'Pendaftaran belum berhasil. Silakan coba lagi.';
    }
  } catch {
    feedback.textContent = 'Pendaftaran belum dapat dikonfirmasi. Silakan coba lagi.';
  } finally {
    submit.disabled = false;
  }
});

const contentNodes = document.querySelectorAll('[data-content]');
if (globalThis.uploadJejamaProof) {
  fetch('/api/site-content')
    .then(response => response.ok ? response.json() : {})
    .then(content => {
      for (const node of contentNodes) {
        const value = content[node.dataset.content];
        if (typeof value === 'string') node.textContent = value;
      }
      globalThis.updateJejamaTimeline?.(content);
      if (content.guidebookUrl) {
        const link = document.querySelector('#guidebook-drive');
        link.href = content.guidebookUrl;
        link.hidden = false;
        document.querySelector('[data-content="guidebook"]').hidden = !content.guidebook;
      }
      if (Array.isArray(content.partners)) {
        const sponsorLogos = document.querySelector('#sponsor-logos');
        const mediaLogos = document.querySelector('#media .media-logos');
        sponsorLogos.replaceChildren();
        mediaLogos.replaceChildren();
        const groups = new Map();
        for (const tier of ['Gold','Silver','Bronze','']) {
          if (!content.partners.some(partner => partner.category !== 'media' && (partner.tier || '') === tier)) continue;
          const group = document.createElement('div');
          group.className = 'sponsor-tier-group';
          group.dataset.tier = tier;
          const title = document.createElement('h3');
          title.textContent = tier ? tier + ' Sponsor' : 'Sponsor';
          const logos = document.createElement('div');
          logos.className = 'sponsor-tier-logos';
          group.append(title,logos);
          sponsorLogos.append(group);
          groups.set(tier,logos);
        }
        for (const sponsor of content.partners) {
          const logos = sponsor.category === 'media' ? mediaLogos : groups.get(sponsor.tier || '');
          if (!logos) continue;
          const card = document.createElement('div');
          card.className = 'organization-logo';
          const image = document.createElement('img');
          image.src = sponsor.asset || '/api/sponsor-logo/' + encodeURIComponent(sponsor.id);
          image.alt = sponsor.name;
          image.loading = 'lazy';
          card.append(image);
          if (sponsor.category === 'sponsor') {
            const name = document.createElement('span');
            name.className = 'sponsor-name';
            name.textContent = sponsor.name;
            card.append(name);
          }
          logos.append(card);
        }
        sponsorLogos.hidden = !sponsorLogos.childElementCount;
        document.querySelector('#sponsor-placeholder').hidden = !sponsorLogos.hidden;
      }
    })
    .catch(() => {});
}
