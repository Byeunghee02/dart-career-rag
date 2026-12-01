# 다른 AWS 계정의 Bedrock 빌려 쓰기 (교차 계정 IAM 역할)

이 계정(계정 A)은 Bedrock 호출이 막혀 있으므로(Error 002), Bedrock 을 쓸 수 있는 다른 계정(계정 B)에
**역할(IAM Role)** 을 하나 만들고, 계정 A 의 질의응답 Lambda 가 그 역할을 맡아(STS AssumeRole) 호출한다.
액세스 키를 주고받지 않고, 15분짜리 임시 자격 증명만 쓰며, 계정 B 는 Claude Sonnet 4.6 호출 외에는 아무 권한도 주지 않는다.

```
계정 A: 질의응답 Lambda 역할 ──sts:AssumeRole(외부 ID)──▶ 계정 B: dart-career-rag-bedrock-invoke 역할
                                                          └─ bedrock:InvokeModel (Claude Sonnet 4.6, global 프로파일)
```

- 비용은 **계정 B** 에 청구된다. 하루 질문 한도(1인 5회) 안에서는 월 몇 센트~1달러 수준.
- 빌려 쓰는 것은 **답변 생성(Claude)** 뿐이다. Knowledge Bases·Titan 임베딩은 문서 버킷·벡터 저장소가 있는 계정에서
  돌아야 해서 이 방식으로는 쓰지 않는다 (검색은 BM25 유지).
- Bedrock 호출 로그(model invocation logging)도 계정 B 에 남는다.

## 1. 계정 A (내 계정): 값 준비

```bash
# 질의응답 Lambda 실행 역할 ARN
aws lambda get-function-configuration \
  --function-name "$(aws cloudformation describe-stacks --stack-name dart-career-rag-dev \
      --query "Stacks[0].Outputs[?OutputKey=='QaFunctionName'].OutputValue" --output text)" \
  --query Role --output text
# 외부 ID (아무 임의 문자열이면 됨. 공개 저장소에 올리지 않는다)
openssl rand -hex 16
```

두 값을 계정 B 소유자에게 전달한다.

## 2. 계정 B (빌려주는 계정)

1. Bedrock 이 되는지 확인: 서울 리전 Bedrock 콘솔 → Playground 에서 Claude Sonnet 4.6 에 한 번 질문
   (Anthropic 첫 사용 양식(FTU)이 없으면 제출. 첫 호출 때 Marketplace 구독이 자동으로 생긴다)
2. IAM → 역할 → 역할 생성 → **사용자 지정 신뢰 정책** 에 아래를 넣는다 (`<...>` 를 1번 값으로 교체)

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "AWS": "<계정 A 질의응답 Lambda 역할 ARN>" },
      "Action": "sts:AssumeRole",
      "Condition": { "StringEquals": { "sts:ExternalId": "<외부 ID>" } }
    }
  ]
}
```

3. 권한 정책은 관리형 정책을 붙이지 말고, 아래 **인라인 정책** 하나만 만든다.
   서울 리전에서 Claude Sonnet 4.6 은 **global 교차 리전 추론 프로파일**(`global.anthropic.claude-sonnet-4-6`)로 호출하므로
   프로파일과, 그 프로파일을 거치는 경우에만 기반 모델을 허용한다 (`<계정B번호>` 교체).

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "InvokeSonnet46GlobalProfile",
      "Effect": "Allow",
      "Action": ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
      "Resource": "arn:aws:bedrock:ap-northeast-2:<계정B번호>:inference-profile/global.anthropic.claude-sonnet-4-6"
    },
    {
      "Sid": "InvokeSonnet46ViaGlobalProfileOnly",
      "Effect": "Allow",
      "Action": ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
      "Resource": [
        "arn:aws:bedrock:*::foundation-model/anthropic.claude-sonnet-4-6",
        "arn:aws:bedrock:::foundation-model/anthropic.claude-sonnet-4-6"
      ],
      "Condition": {
        "StringEquals": {
          "bedrock:InferenceProfileArn": "arn:aws:bedrock:ap-northeast-2:<계정B번호>:inference-profile/global.anthropic.claude-sonnet-4-6"
        }
      }
    }
  ]
}
```

4. 역할 이름: `dart-career-rag-bedrock-invoke` → 생성된 **역할 ARN** 을 계정 A 에 전달
5. (권장) 계정 B 에 AWS Budgets 월 예산 알림을 걸어 둔다

## 3. 계정 A: 연결하고 배포

`.env.deploy` (Git 에 올라가지 않음)에 추가:

```
BEDROCK_ROLE_ARN=arn:aws:iam::<계정B번호>:role/dart-career-rag-bedrock-invoke
BEDROCK_EXTERNAL_ID=<외부 ID>
BEDROCK_MODEL_ID=global.anthropic.claude-sonnet-4-6
ENABLE_GENERATION=true
```

```bash
bash scripts/deploy.sh
curl -s "$(aws cloudformation describe-stacks --stack-name dart-career-rag-dev \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)/health" | grep -o '"bedrockAccount":"[0-9a-z]*"'
bash scripts/smoke_test.sh     # 4번 /chat 의 "mode" 가 "generation" 이면 성공
```

## 문제 해결

| 증상 (`generationError`) | 원인 · 조치 |
|---|---|
| "다른 계정의 Bedrock 역할을 맡지 못했습니다" | 계정 B 신뢰 정책의 Principal ARN·외부 ID 오타, 또는 계정 A 를 다시 배포해 Lambda 역할이 새로 만들어짐 → ARN 다시 확인 |
| "모델 호출 권한이 없습니다" | 계정 B 인라인 정책의 모델 ARN·리전 확인 |
| "Error 002" | 계정 B 도 Bedrock 이 막힌 계정 |
| "on-demand throughput isn't supported" / inference profile 안내 | 모델 ID 를 기반 ID(`anthropic.claude-sonnet-4-6`)로 넣은 경우 → `BEDROCK_MODEL_ID=global.anthropic.claude-sonnet-4-6` |

연결을 끊을 때: `.env.deploy` 에서 세 줄을 지우고 `bash scripts/deploy.sh`, 계정 B 에서 역할 삭제.
