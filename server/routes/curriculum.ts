import { Router } from 'express';
import { curriculumSubjectsRouter } from './curriculum/subjects.js';
import { curriculumPlannedTestsRouter } from './curriculum/plannedTests.js';
import { curriculumChaptersLecturesRouter } from './curriculum/chaptersLectures.js';
import { curriculumDppsPyqsRouter } from './curriculum/dppsPyqs.js';

export const curriculumRouter = Router();

curriculumRouter.use(curriculumSubjectsRouter);
curriculumRouter.use(curriculumPlannedTestsRouter);
curriculumRouter.use(curriculumChaptersLecturesRouter);
curriculumRouter.use(curriculumDppsPyqsRouter);
