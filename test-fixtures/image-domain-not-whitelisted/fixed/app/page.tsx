import Image from "next/image";

export default function Page() {
  return (
    <>
      <Image src="https://images.unsplash.com/photo-1.jpg" alt="One" width={800} height={400} />
      <Image src="https://res.cloudinary.com/demo/two.jpg" alt="Two" width={800} height={400} />
    </>
  );
}
