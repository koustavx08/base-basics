#[tokio::main]
async fn main() -> std::io::Result<()> {
    base_basics::serve(3000).await
}
