import { Component } from "preact";

export default class CleanClass extends Component<object, { width: number }> {
  state = { width: 0 };
  onResize = () => this.setState({ width: window.innerWidth });

  componentDidMount() {
    window.addEventListener("resize", this.onResize);
  }

  componentWillUnmount() {
    window.removeEventListener("resize", this.onResize);
  }

  render() {
    return <p>{this.state.width}</p>;
  }
}
