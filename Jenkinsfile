// ---------------------------------------------------------------------------
// ShortlistOS delivery pipeline
//
// Five stages: Checkout -> Build image -> Test -> Push to ECR -> Deploy via SSM
//
// Prerequisites on the Jenkins controller/agent:
//   * Docker Engine and the AWS CLI v2 on PATH
//   * an SSH-less EC2 target tagged Name=shortlistos-app with the SSM agent
//   * a Jenkins credential of type "AWS Credentials" with id `shortlistos-aws`
//   * the target instance role can pull ECR, read the deploy script from S3,
//     read the ShortlistOS secrets and write DynamoDB/S3
//   * a running HTTPS edge (scripts/shortlistos-edge.sh) at EDGE_URL
//
// No secret, account id or key is stored in this file.
// ---------------------------------------------------------------------------

pipeline {
  agent any

  options {
    disableConcurrentBuilds()
    timeout(time: 30, unit: 'MINUTES')
    buildDiscarder(logRotator(numToKeepStr: '15', artifactNumToKeepStr: '5'))
  }

  environment {
    AWS_REGION            = 'ap-south-1'
    AWS_CREDENTIALS       = 'shortlistos-aws'
    ECR_REPO              = 'shortlistos'
    APP_TAG_NAME          = 'shortlistos-app'
    EDGE_URL              = 'https://16.4.81.12.sslip.io'
    S3_BUCKET             = 'shortlistos-resumes-rushi-20261211'
    DYNAMO_JOBS_TABLE     = 'ShortlistOS_Jobs'
    DYNAMO_CANDIDATES_TABLE = 'ShortlistOS_Candidates'
    GEMINI_SECRET_ID      = 'shortlistos/gemini-api-key'
    ADMIN_SECRET_ID       = 'shortlistos/admin-password'
    SESSION_SECRET_ID     = 'shortlistos/session-secret'
    IMAGE_TAG             = "build-${env.BUILD_NUMBER}"
  }

  stages {
    stage('Checkout') {
      steps {
        checkout scm
        sh '''
          set -eu
          echo "Commit: $(git rev-parse --short HEAD)"
          echo "Image tag: ${IMAGE_TAG}"
        '''
      }
    }

    stage('Build image') {
      steps {
        sh '''
          set -eu
          docker build \
            --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
            --label "org.opencontainers.image.source=https://github.com/DevRushi-engg/Hirelens" \
            -t "${ECR_REPO}:${IMAGE_TAG}" \
            -t "${ECR_REPO}:latest" .
        '''
      }
    }

    stage('Test') {
      steps {
        // The image already ran pytest while building; this stage proves the
        // exact artifact being shipped is green in a clean container.
        sh '''
          set -eu
          docker run --rm --entrypoint python "${ECR_REPO}:${IMAGE_TAG}" -m pytest -q
        '''
      }
    }

    stage('Push to ECR') {
      steps {
        withCredentials([[$class: 'AmazonWebServicesCredentialsBinding', credentialsId: env.AWS_CREDENTIALS]]) {
          sh '''
            set -eu
            ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
            REGISTRY="${ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"

            aws ecr describe-repositories --region "$AWS_REGION" --repository-names "$ECR_REPO" >/dev/null 2>&1 \
              || aws ecr create-repository \
                   --region "$AWS_REGION" \
                   --repository-name "$ECR_REPO" \
                   --image-scanning-configuration scanOnPush=true >/dev/null

            aws ecr get-login-password --region "$AWS_REGION" \
              | docker login --username AWS --password-stdin "$REGISTRY"

            docker tag "${ECR_REPO}:${IMAGE_TAG}" "${REGISTRY}/${ECR_REPO}:${IMAGE_TAG}"
            docker tag "${ECR_REPO}:${IMAGE_TAG}" "${REGISTRY}/${ECR_REPO}:latest"
            docker push "${REGISTRY}/${ECR_REPO}:${IMAGE_TAG}"
            docker push "${REGISTRY}/${ECR_REPO}:latest"

            printf '%s' "$REGISTRY" > .ecr-registry
          '''
        }
      }
    }

    stage('Deploy via SSM') {
      steps {
        withCredentials([[$class: 'AmazonWebServicesCredentialsBinding', credentialsId: env.AWS_CREDENTIALS]]) {
          sh '''
            set -eu
            REGISTRY=$(cat .ecr-registry)
            IMAGE="${REGISTRY}/${ECR_REPO}:${IMAGE_TAG}"

            INSTANCE_ID=$(aws ec2 describe-instances \
              --region "$AWS_REGION" \
              --filters "Name=tag:Name,Values=${APP_TAG_NAME}" "Name=instance-state-name,Values=running" \
              --query 'Reservations[0].Instances[0].InstanceId' --output text)

            if [ -z "$INSTANCE_ID" ] || [ "$INSTANCE_ID" = "None" ]; then
              echo "No running instance tagged Name=${APP_TAG_NAME}" >&2
              exit 1
            fi

            # Render the remote script from placeholders, then upload it so the
            # SSM command stays a single, safely quoted line.
            cat > deploy-remote.sh <<'REMOTE'
#!/bin/bash
set -euo pipefail
export AWS_DEFAULT_REGION="__REGION__"
REGISTRY="__REGISTRY__"
IMAGE="__IMAGE__"

aws ecr get-login-password --region "$AWS_DEFAULT_REGION" \
  | docker login --username AWS --password-stdin "$REGISTRY"

docker pull "$IMAGE"
docker rm -f shortlistos >/dev/null 2>&1 || true

GEMINI_KEY=$(aws secretsmanager get-secret-value \
  --region "$AWS_DEFAULT_REGION" \
  --secret-id "__SECRET_ID__" \
  --query SecretString --output text)
ADMIN_PASSWORD=$(aws secretsmanager get-secret-value \
  --region "$AWS_DEFAULT_REGION" \
  --secret-id "__ADMIN_SECRET__" \
  --query SecretString --output text)
SESSION_SECRET=$(aws secretsmanager get-secret-value \
  --region "$AWS_DEFAULT_REGION" \
  --secret-id "__SESSION_SECRET__" \
  --query SecretString --output text)

docker run -d \
  --name shortlistos \
  --restart unless-stopped \
  -p 8000:8000 \
  -e STORAGE_MODE=aws \
  -e AWS_REGION="__REGION__" \
  -e S3_BUCKET_NAME="__BUCKET__" \
  -e DYNAMO_JOBS_TABLE="__JOBS_TABLE__" \
  -e DYNAMO_CANDIDATES_TABLE="__CANDIDATES_TABLE__" \
  -e GEMINI_MODEL="gemini-3.5-flash-lite" \
  -e GEMINI_API_KEY="$GEMINI_KEY" \
  -e SHORTLISTOS_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  -e SHORTLISTOS_SESSION_SECRET="$SESSION_SECRET" \
  -e SHORTLISTOS_COOKIE_SECURE="true" \
  "$IMAGE"

docker image prune -f >/dev/null 2>&1 || true

# Fail the deploy on the host itself if the new container cannot boot (for
# example when a required secret is missing and the app refuses to start).
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 3 http://127.0.0.1:8000/health >/dev/null; then
    echo "Origin health: ok"
    exit 0
  fi
  sleep 3
done
echo "Origin health check failed on the instance" >&2
docker logs --tail 50 shortlistos >&2 || true
exit 1
REMOTE

            sed -i \
              -e "s|__REGION__|${AWS_REGION}|g" \
              -e "s|__REGISTRY__|${REGISTRY}|g" \
              -e "s|__IMAGE__|${IMAGE}|g" \
              -e "s|__SECRET_ID__|${GEMINI_SECRET_ID}|g" \
              -e "s|__ADMIN_SECRET__|${ADMIN_SECRET_ID}|g" \
              -e "s|__SESSION_SECRET__|${SESSION_SECRET_ID}|g" \
              -e "s|__BUCKET__|${S3_BUCKET}|g" \
              -e "s|__JOBS_TABLE__|${DYNAMO_JOBS_TABLE}|g" \
              -e "s|__CANDIDATES_TABLE__|${DYNAMO_CANDIDATES_TABLE}|g" \
              deploy-remote.sh

            aws s3 cp deploy-remote.sh \
              "s3://${S3_BUCKET}/deploy/shortlistos-deploy.sh" \
              --region "$AWS_REGION"

            # JSON parameters avoid CLI shorthand quoting surprises with && and URLs.
            cat > ssm-params.json <<PARAMS
{
  "commands": [
    "aws s3 cp s3://${S3_BUCKET}/deploy/shortlistos-deploy.sh /tmp/shortlistos-deploy.sh --region ${AWS_REGION} && bash /tmp/shortlistos-deploy.sh"
  ]
}
PARAMS

            COMMAND_ID=$(aws ssm send-command \
              --region "$AWS_REGION" \
              --instance-ids "$INSTANCE_ID" \
              --document-name "AWS-RunShellScript" \
              --comment "ShortlistOS ${IMAGE_TAG}" \
              --parameters file://ssm-params.json \
              --query 'Command.CommandId' --output text)

            echo "SSM command: $COMMAND_ID"
            aws ssm wait command-executed \
              --region "$AWS_REGION" \
              --command-id "$COMMAND_ID" \
              --instance-id "$INSTANCE_ID" || true

            STATUS=$(aws ssm get-command-invocation \
              --region "$AWS_REGION" \
              --command-id "$COMMAND_ID" \
              --instance-id "$INSTANCE_ID" \
              --query 'Status' --output text)
            echo "SSM status: $STATUS"

            if [ "$STATUS" != "Success" ]; then
              aws ssm get-command-invocation \
                --region "$AWS_REGION" \
                --command-id "$COMMAND_ID" \
                --instance-id "$INSTANCE_ID" \
                --query 'StandardErrorContent' --output text >&2 || true
              exit 1
            fi

            for attempt in $(seq 1 24); do
              if curl -fsS --max-time 8 "${EDGE_URL}/health"; then
                echo
                echo "Deployed: ${EDGE_URL}"
                exit 0
              fi
              echo "Waiting for the edge to become healthy (${attempt}/24)..."
              sleep 5
            done

            echo "Health check timed out for ${EDGE_URL}" >&2
            exit 1
          '''
        }
      }
    }
  }

  post {
    always {
      sh 'docker image prune -f >/dev/null 2>&1 || true'
    }
    success {
      echo 'ShortlistOS deployed successfully.'
    }
    failure {
      echo 'ShortlistOS pipeline failed. Check the stage logs and the SSM invocation output.'
    }
  }
}
