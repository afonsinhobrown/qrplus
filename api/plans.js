import { json } from './_db.js';
import { getFeesAndPlans } from './_plans.js';

// Planos de adesao e regras de custos publicas (landing page e portal do promotor).
export default async function handler(req, res) {
  try {
    json(res, 200, await getFeesAndPlans());
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
