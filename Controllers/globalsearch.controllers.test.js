import {describe, test, expect, vi} from 'vitest';
import controllers from './globalsearch.controllers.js';
const response = () => ({status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis()});

describe('global search controller', () => {
  test('search and count are available without an enable flag', async () => {
    const service = {search: vi.fn().mockResolvedValue({results: []}), count: vi.fn().mockResolvedValue({total_count: 1})};
    const handler = controllers.createControllers({service});
    const res = response();
    await handler.search({body: {input: 'cancer'}}, res);
    await handler.count({body: {input: 'cancer'}}, res);
    expect(service.search).toHaveBeenCalledWith({input: 'cancer'});
    expect(service.count).toHaveBeenCalledWith({input: 'cancer'});
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenLastCalledWith({status: 'success', data: {total_count: 1}});
  });

  test('returns existing envelope and safe explicit errors', async () => {
    const service = {search: vi.fn().mockResolvedValue({results: []}), count: vi.fn().mockRejectedValue(new Error('private host/password'))};
    const handler = controllers.createControllers({service});
    const res = response();
    await handler.search({body: {input: 'x'}}, res);
    expect(res.json).toHaveBeenLastCalledWith({status: 'success', data: {results: []}});
    await handler.count({body: {input: 'x'}}, res);
    expect(res.status).toHaveBeenLastCalledWith(503);
    expect(res.json).toHaveBeenLastCalledWith({status: 'error', code: 'GLOBAL_SEARCH_UNAVAILABLE', message: 'Global search is temporarily unavailable.'});
  });
});
