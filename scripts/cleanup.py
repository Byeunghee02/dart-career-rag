"""스택 삭제 전 S3 버킷(버전 포함)을 비운다. 사용: python scripts/cleanup.py

이후 `sam delete --stack-name dart-career-rag-dev` 로 스택을 삭제한다.
boto3 가 필요하다: pip install boto3
"""
import os
import sys

import boto3

STACK = os.environ.get("STACK_NAME", "dart-career-rag-dev")
REGION = os.environ.get("AWS_REGION", "ap-northeast-2")


def main() -> int:
    bedrock = boto3.client("bedrock", region_name=REGION)
    if bedrock.get_model_invocation_logging_configuration().get("loggingConfig"):
        bedrock.delete_model_invocation_logging_configuration()
        print("Bedrock 호출 로그 설정을 껐습니다 (역할 삭제 전 필요).")
    cfn = boto3.client("cloudformation", region_name=REGION)
    outputs = {o["OutputKey"]: o["OutputValue"] for o in cfn.describe_stacks(StackName=STACK)["Stacks"][0]["Outputs"]}
    s3 = boto3.resource("s3", region_name=REGION)
    for key in ("DocumentBucketName", "FrontendBucketName", "TrailBucketName"):
        name = outputs.get(key)
        if not name:
            continue
        answer = input(f"{name} 버킷의 모든 객체(이전 버전 포함)를 삭제할까요? [y/N] ")
        if answer.lower() != "y":
            print("건너뜀")
            continue
        s3.Bucket(name).object_versions.delete()
        print(f"비움: {name}")
    print(f"이제 실행하세요: sam delete --stack-name {STACK} --region {REGION}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
