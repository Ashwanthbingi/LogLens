import { IncidentSchema, InvestigationListSchema, InvestigationRunSchema } from '@loglens/contracts';
import { Router } from 'express';
import type { InvestigationService } from '../../application/investigation/investigationService.js';

export function createInvestigationRouter(service: InvestigationService): Router {
  const incidents = Router();
  incidents.post('/', async (request, response) => {
    response.status(201).json(IncidentSchema.parse(await service.createIncident(request.body)));
  });
  incidents.post('/:incidentId/investigations', async (request, response) => {
    response
      .status(202)
      .json(
        InvestigationRunSchema.parse(await service.createInvestigation(request.params.incidentId ?? '', request.body)),
      );
  });
  incidents.get('/:incidentId/investigations', async (request, response) => {
    response.json(InvestigationListSchema.parse(await service.listInvestigations(request.params.incidentId ?? '')));
  });
  incidents.patch('/:incidentId/status', async (request, response) => {
    response.json(
      IncidentSchema.parse(await service.updateIncidentStatus(request.params.incidentId ?? '', request.body)),
    );
  });
  incidents.get('/:incidentId', async (request, response) => {
    response.json(IncidentSchema.parse(await service.getIncident(request.params.incidentId ?? '')));
  });

  const investigations = Router();
  investigations.get('/:investigationId', async (request, response) => {
    response.json(InvestigationRunSchema.parse(await service.getInvestigation(request.params.investigationId ?? '')));
  });

  const router = Router();
  router.use('/incidents', incidents);
  router.use('/investigations', investigations);
  return router;
}
