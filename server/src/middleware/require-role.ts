import type { NextFunction, Request, Response } from 'express';

export function requireRole(role: 'user' | 'admin') {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (!request.authenticatedUser) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }

    if (request.authenticatedUser.role !== role) {
      response.status(403).json({ error: 'You do not have permission to access this resource.' });
      return;
    }

    next();
  };
}
