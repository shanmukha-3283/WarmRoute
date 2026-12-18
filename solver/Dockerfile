FROM public.ecr.aws/lambda/python:3.12

COPY solver/requirements.txt ${LAMBDA_TASK_ROOT}/requirements.txt
RUN pip install --no-cache-dir -r ${LAMBDA_TASK_ROOT}/requirements.txt

COPY solver/ ${LAMBDA_TASK_ROOT}/solver/
COPY api/ ${LAMBDA_TASK_ROOT}/api/
COPY data/ ${LAMBDA_TASK_ROOT}/data/

CMD ["api.solver_handler.handler"]
