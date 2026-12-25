import { ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { GeoApiService } from './geo-api.service.js';

const MARSEILLE = { nom: 'Marseille', code: '13055', codesPostaux: ['13001', '13002'], departement: { code: '13', nom: 'Bouches-du-Rhône' } };
const reponse = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status });

describe('GeoApiService', () => {
  const fetchSimule = vi.fn<typeof fetch>();
  let service: GeoApiService;

  beforeEach(() => {
    fetchSimule.mockReset();
    vi.stubGlobal('fetch', fetchSimule);
    service = new GeoApiService({ get: () => 'https://geo.test' } as unknown as ConfigService);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('cherche par nom : une ligne par code postal', async () => {
    fetchSimule.mockResolvedValueOnce(reponse([MARSEILLE]));
    expect(await service.rechercher('Marseille')).toEqual([
      { nom: 'Marseille', codeInsee: '13055', codePostal: '13001', departement: 'Bouches-du-Rhône (13)' },
      { nom: 'Marseille', codeInsee: '13055', codePostal: '13002', departement: 'Bouches-du-Rhône (13)' },
    ]);
    expect(fetchSimule.mock.calls[0][0]).toBe(
      'https://geo.test/communes?nom=Marseille&fields=nom,code,codesPostaux,departement&boost=population&limit=10',
    );
  });

  it('développe « St » et « Ste », inconnus de l’API', async () => {
    fetchSimule.mockImplementation(async () => reponse([]));
    await service.rechercher('St Denis');
    await service.rechercher('Bourg-ste-Marie');
    expect(fetchSimule.mock.calls.map(([u]) => (u as string).match(/nom=([^&]+)/)?.[1])).toEqual(['Saint-Denis', 'Bourg-Sainte-Marie']);
  });

  it('cherche par code postal : seulement ce code postal, et garde la réponse en cache', async () => {
    fetchSimule.mockResolvedValueOnce(reponse([MARSEILLE]));
    expect((await service.rechercher('13002')).map((c) => c.codePostal)).toEqual(['13002']);
    await service.rechercher('13002');
    expect(fetchSimule).toHaveBeenCalledTimes(1);
  });

  it('vérifie un couple code INSEE / code postal', async () => {
    fetchSimule.mockResolvedValueOnce(reponse(MARSEILLE));
    expect(await service.verifier('13055', '13002')).toMatchObject({ nom: 'Marseille', codePostal: '13002' });
    expect(await service.verifier('13055', '75001')).toBeNull(); // même réponse, en cache
    fetchSimule.mockResolvedValueOnce(reponse({ message: 'introuvable' }, 404));
    expect(await service.verifier('99999', '13002')).toBeNull();
  });

  it('signale une API injoignable ou en erreur par un 503 clair', async () => {
    fetchSimule.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(service.rechercher('Lyon')).rejects.toBeInstanceOf(ServiceUnavailableException);
    fetchSimule.mockResolvedValueOnce(reponse({}, 502));
    await expect(service.rechercher('Lille')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
